/** Accept a Nepal mobile number, or an explicitly international number. Never guess another country. */
export function normalizeWhatsAppPhone(value:string|null|undefined):string|null {
  if (!value || !/^[+\d\s().-]+$/.test(value.trim())) return null;
  const compact=value.trim().replace(/[\s().-]/g,"");
  if (/^9\d{9}$/.test(compact)) return "977"+compact;
  if (/^9779\d{9}$/.test(compact)) return compact;
  const international=compact.startsWith("+")?compact.slice(1):compact.startsWith("00")?compact.slice(2):"";
  if (!/^[1-9]\d{7,14}$/.test(international)) return null;
  if (international.startsWith("977")&&!/^9779\d{9}$/.test(international)) return null;
  return international;
}

export type ProfileContact = {
  guardianName:string|null;guardianPhone:string|null;
  fatherName:string|null;fatherPhone:string|null;
  motherName:string|null;motherPhone:string|null;
};
export function whatsappContacts(profile:ProfileContact|null) {
  if (!profile) return [];
  const fields=[
    {id:"guardian",name:profile.guardianName,phone:profile.guardianPhone,label:"Guardian"},
    {id:"father",name:profile.fatherName,phone:profile.fatherPhone,label:"Father"},
    {id:"mother",name:profile.motherName,phone:profile.motherPhone,label:"Mother"},
  ];
  return fields.flatMap(contact=>{
    const number=normalizeWhatsAppPhone(contact.phone);
    return number?[{id:contact.id,name:contact.name?.trim()||contact.label,relationship:contact.label,number}]:[];
  });
}
