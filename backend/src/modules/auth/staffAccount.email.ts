/** Email-safe brand lockup with no external assets or tracking pixels. */
export type StaffAccountEmailContent = {
  subject: string;
  message: string;
  actionLabel: string;
  expiresIn: string;
  link: URL;
};

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]!));
}

export function renderStaffAccountHtml(content: StaffAccountEmailContent) {
  const { subject, message, actionLabel, expiresIn, link } = content;
  // Keep the exact direct URL, including its token fragment. Never rewrite it
  // through a redirect, add a query parameter, or request an external image.
  if (!["https:", "http:"].includes(link.protocol) || link.username || link.password) {
    throw new Error("Invalid staff account link origin");
  }
  const href = escapeHtml(link.href);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head><body style="margin:0;padding:0;background:#f3f6f8;-webkit-text-size-adjust:100%;font-family:Arial,Helvetica,sans-serif;color:#334155"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f6f8"><tr><td align="center" style="padding:24px 12px"><!--[if mso]><table role="presentation" width="600" align="center"><tr><td><![endif]--><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fff;border:1px solid #dfe7ee;border-radius:12px;border-collapse:separate"><tr><td style="padding:26px 24px 20px;border-bottom:1px solid #e5eaf0;border-top:4px solid #0f766e;border-radius:12px 12px 0 0"><div style="font-family:Georgia,serif;font-size:34px;font-weight:bold;line-height:1.35;color:#193a5b">Zentara <span lang="ne" style="color:#c8102e;font-family:Arial,sans-serif">शिक्षा</span></div><div style="font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#526479;line-height:1.5;letter-spacing:0.5px">ZENTARA SHIKSHYA</div></td></tr><tr><td style="padding:26px 24px 30px"><span style="display:inline-block;padding:7px 12px;border-radius:6px;font-size:12px;font-weight:bold;color:#115e59;background:#e4f3f0">Staff account</span><h1 style="margin:16px 0 14px;font-size:25px;line-height:1.3;color:#172a40">${escapeHtml(actionLabel)}</h1><p style="margin:0 0 24px;font-size:16px;line-height:1.65;color:#334155">${escapeHtml(message)}</p><table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 24px"><tr><td bgcolor="#0f766e" style="border-radius:8px"><a href="${href}" style="display:inline-block;border:1px solid #0f766e;border-radius:8px;padding:14px 24px;font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;background:#0f766e">${escapeHtml(actionLabel)}</a></td></tr></table><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;border:1px solid #e0e8ed;border-radius:8px;background:#f5f7fa"><tr><td style="padding:14px;color:#34465b;font-size:14px;line-height:1.65"><strong style="color:#193a5b">Secure, single-use link</strong><br>This link expires in <strong>${escapeHtml(expiresIn)}</strong>. Do not share it with anyone.</td></tr></table><p style="margin:0 0 8px;color:#64748b;font-size:13px;line-height:1.5">If the button doesn't work, copy and paste this address into your browser:</p><p style="margin:0 0 20px;font-size:12px;line-height:1.6;color:#0f766e;word-break:break-all;overflow-wrap:anywhere">${href}</p><p style="margin:0;color:#64748b;font-size:14px;line-height:1.6">If you weren't expecting this email, you can ignore it.</p></td></tr><tr><td style="padding:20px 24px;border-top:1px solid #e5eaf0;background:#f8fafc;border-radius:0 0 12px 12px;color:#526479;font-size:12px;line-height:1.6"><strong style="color:#193a5b">Zentara Shikshya</strong><br>A product of Zentara Labs Pvt Ltd</td></tr></table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`;
}
