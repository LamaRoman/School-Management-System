"""Read a local public schema and rehearse the finance migrations on an isolated restore.

Run in backend with ./node_modules/.bin/dotenv -e .env -- python3 scripts/rehearse-finance.py
No application credentials, row contents or database dumps are printed or retained.
"""
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from urllib.parse import urlparse, unquote, parse_qs

def binary(name):
    return shutil.which(name) or "/Applications/Postgres.app/Contents/Versions/latest/bin/" + name

def run(command, *args, env=None, **opts):
    return subprocess.run([binary(command), *args], env=env, check=True, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, **opts).stdout

def check():
    url = urlparse(os.environ["DATABASE_URL"])
    if url.hostname not in ("localhost", "127.0.0.1", "::1") or parse_qs(url.query).get("schema", ["public"]) != ["public"]:
        raise SystemExit("Only a local public schema is supported.")
    base = {k: v for k, v in os.environ.items() if not k.startswith("PG") and "DATABASE_URL" not in k}
    source = dict(base, PGHOST=url.hostname, PGPORT=str(url.port or 5432),
                  PGUSER=unquote(url.username or ""), PGPASSWORD=unquote(url.password or ""),
                  PGDATABASE=unquote(url.path[1:]), PGOPTIONS="-c default_transaction_read_only=on")
    with tempfile.TemporaryDirectory(prefix="finance-", dir="/private/tmp" if Path("/private/tmp").exists() else None) as tmp:
        data = tmp + "/cluster"
        target = dict(base, PGHOST=tmp, PGUSER="rehearsal", PGDATABASE="postgres", PGPORT="55468")
        run("initdb", "-D", data, "-U", "rehearsal", "--auth-local=trust", "--auth-host=reject",
            "--locale=C", "--encoding=UTF8", env=target)
        run("pg_ctl", "-D", data, "-l", tmp + "/server.log", "-o",
            "-c listen_addresses='' -k " + tmp + " -p 55468", "-w", "start", env=target)
        try:
            def sql(statement):
                return run("psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", statement, env=target).decode().strip()
            if sql("SHOW data_directory") != str(Path(data).resolve()):
                raise RuntimeError("Unexpected rehearsal data directory")
            archive = tmp + "/local.dump"
            run("pg_dump", "--lock-wait-timeout=5s", "-Fc", "--schema=public", "-f", archive, env=source)
            toc = run("pg_restore", "-l", archive, env=target).decode().splitlines()
            selection = tmp + "/restore.list"
            Path(selection).write_text("\n".join(line for line in toc if " SCHEMA - public " not in line) + "\n")
            run("pg_restore", "--exit-on-error", "-L", selection, "--no-owner", "--no-privileges", "-d", "postgres", archive, env=target)
            applied = set(sql("SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL").splitlines())
            paths = sorted(Path("prisma/migrations").glob("*/migration.sql"))
            pending = [p for p in paths if p.parent.name not in applied]
            print("Restored locally. Pending migrations:", len(pending))
            if any(p.parent.name > "20261218000700_enrollment_fee_start" for p in pending):
                raise SystemExit("Unexpected migration after this release.")
            def replay(path):
                print("Rehearsing", path.parent.name, flush=True)
                run("psql", "-X", "-1", "-v", "ON_ERROR_STOP=1", "-f", str(path), env=target)
            def original_columns():
                return sql("""SELECT quote_ident(table_name), string_agg(quote_ident(column_name), ',' ORDER BY ordinal_position)
              FROM information_schema.columns WHERE table_schema='public' AND table_name <> '_prisma_migrations'
              GROUP BY table_name ORDER BY table_name""").splitlines()
            columns = original_columns()
            def fingerprint():
                result = {}
                for row in columns:
                    table, fields = row.split("|")
                    query = f"COPY (SELECT row_to_json(r)::text AS original FROM (SELECT {fields} FROM {table}) r ORDER BY 1) TO STDOUT"
                    digest = hashlib.sha256()
                    count = 0
                    with subprocess.Popen([binary("psql"), "-XqAt", "-v", "ON_ERROR_STOP=1", "-c", query],
                                          env=target, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as stream:
                        for line in stream.stdout:
                            digest.update(line)
                            count += 1
                        if stream.wait():
                            raise RuntimeError("Table comparison failed")
                    result[table] = (count, digest.digest())
                return result
            original = fingerprint()
            if "stock_items" in original:
                print("Legacy blank or numeric stock units:", sql("""SELECT count(*) FROM stock_items
                  WHERE btrim(unit)='' OR btrim(unit) ~ '^[0-9]+([.,][0-9]+)?$'"""))
            def balances():
                return sql("""SELECT count(*), sum(debit), sum(credit) FROM accounting_lines;
                  SELECT count(*), sum(amount) FROM fee_payments WHERE deleted_at IS NULL;
                  SELECT count(*), sum(quantity), sum(stock_value) FROM stock_items;
                  SELECT count(*), sum(total) FROM stock_documents;""")
            totals = balances()
            for path in pending:
                if not path.parent.name.startswith("20261218"):
                    replay(path)
            baseline = fingerprint()
            print("Pre-release migration differences:", [t for t in original if original[t] != baseline[t]])
            if any(original[t][0] != baseline[t][0] or (original[t] != baseline[t] and t not in {"stock_items","accounting_ledgers"}) for t in original):
                raise RuntimeError("Unexpected pre-release difference")
            columns = original_columns()
            before = fingerprint()
            for path in pending:
                if path.parent.name.startswith("20261218"):
                    replay(path)
            after = fingerprint()
            if balances() != totals:
                raise RuntimeError("Financial totals differ")
            print("Financial totals matched through all pending migrations.")
            if before != after:
                raise RuntimeError("Changed original rows in " + str([t for t in before if before[t] != after[t]]))
            print("Original rows identical across", len(before), "tables.", sum(v[0] for v in before.values()), "rows.")
            print("Original finance rows:", {t: before[t][0] for t in before if t in
                ["fee_payments","stock_documents","stock_items","accounting_lines","accounting_journals"]})
        finally:
            run("pg_ctl", "-D", data, "-m", "fast", "-w", "stop", env=target)

if __name__ == "__main__":
    try:
        check()
    except subprocess.CalledProcessError as error:
        print(Path(error.cmd[0]).name, "failed.", error.stderr.decode().splitlines()[0][:160] if error.stderr else "")
        raise SystemExit(1)
