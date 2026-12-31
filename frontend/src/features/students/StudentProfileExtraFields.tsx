import { Field } from "./profile/profileFields";

const definitions = [
  { key: "fatherPhone", label: "Father's phone", maxLength: 30, phone: true },
  { key: "motherPhone", label: "Mother's phone", maxLength: 30, phone: true },
  { key: "fatherOccupation", label: "Father's occupation", maxLength: 200 },
  { key: "motherOccupation", label: "Mother's occupation", maxLength: 200 },
  { key: "foodAllergy", label: "Food allergy", maxLength: 500, hint: "e.g. Peanuts, milk, or none known" },
  { key: "governmentStudentId", label: "Government-issued student ID", maxLength: 100,
    hint: "Enter only if one has been issued. This is not the internal student ID." },
  { key: "parentEmail", label: "Parent email", maxLength: 254, email: true },
  { key: "medicalCondition", label: "Medical condition / disease", maxLength: 200, hint: "e.g. Asthma, diabetes, or none known" },
  { key: "medicalDetails", label: "Medical details", maxLength: 2000, multiline: true, hint: "Medication, special precautions or other relevant details" },
] as const;

type ProfileKey = typeof definitions[number]["key"];
export type StudentProfileExtraData = Partial<Record<ProfileKey, string | null>> & { transportationRequired?: boolean | null };
export type StudentProfileExtraValues = Record<ProfileKey, string> & { transportationRequired: boolean | null };

export function studentProfileExtraValues(data: StudentProfileExtraData = {}): StudentProfileExtraValues {
  return { ...Object.fromEntries(definitions.map(({ key }) => [key, data[key] ?? ""])), transportationRequired: data.transportationRequired ?? null } as StudentProfileExtraValues;
}

export function GovernmentStudentIdField({value,onChange,disabled}:{value:string;onChange:(value:string)=>void;disabled?:boolean}) {
  return <label className="label">Government-issued student ID
    <input className="input mt-1" type="text" maxLength={100} value={value} onChange={e=>onChange(e.target.value)} disabled={disabled}/>
    <span className="block text-xs text-slate-500 mt-1 font-normal">Enter only if one has been issued.</span>
  </label>;
}

export function StudentProfileExtraFields({ values, onChange, disabled }: {
  values: StudentProfileExtraValues;
  onChange: (key: ProfileKey | "transportationRequired", value: string | boolean | null) => void;
  disabled?: boolean;
}) {
  return <>{definitions.filter(d=>d.key!=="governmentStudentId").map(definition => {
    const { key, label, maxLength } = definition;
    const phone = "phone" in definition;
    const hint = "hint" in definition ? definition.hint : undefined;
    return <label className="label" key={key}>{label}
      {"multiline" in definition ? <textarea className="input mt-1 min-h-20" maxLength={maxLength} value={values[key]}
        disabled={disabled} onChange={e => onChange(key, e.target.value)} placeholder={hint} /> :
        <input className="input mt-1" type={phone ? "tel" : "email" in definition ? "email" : "text"} maxLength={maxLength}
          value={values[key]} disabled={disabled} onChange={e => onChange(key, e.target.value)}
          placeholder={hint} />}
    </label>;
  })}<label className="label">Transportation required
    <select className="input mt-1" disabled={disabled} value={values.transportationRequired === null ? "" : values.transportationRequired ? "yes" : "no"}
      onChange={e => onChange("transportationRequired", e.target.value === "" ? null : e.target.value === "yes")}>
      <option value="">Not specified</option><option value="yes">Yes</option><option value="no">No</option>
    </select>
  </label></>;
}

export function StudentProfileExtraDetails({ values }: { values: StudentProfileExtraData }) {
  return <>{definitions.filter(d=>d.key!=="governmentStudentId").map(({ key, label }) => <Field key={key} label={label} value={values[key]} />)}<Field label="Transportation required" value={values.transportationRequired == null ? undefined : values.transportationRequired ? "Yes" : "No"}/></>;
}
