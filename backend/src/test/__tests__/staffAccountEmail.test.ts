import { renderStaffAccountHtml } from "../../modules/auth/staffAccount.email";
import { sendStaffAccountEmail } from "../../modules/auth/staffEmailDelivery";
const link = new URL("https://school.zentaralabs.com/set-up-staff-account#token=synthetic-only-not-a-real-token");
const content={subject:"Set up your Zentara Shikshya staff account",message:"Set your password and verify your email.",actionLabel:"Set up your staff account",expiresIn:"48 hours",link};

it("renders branding, action and single-use expiry with the exact direct URL and no remote resources",()=>{
 const html=renderStaffAccountHtml(content);
 expect(html).toContain("font-size:34px;font-weight:bold");expect(html).toContain("Zentara");expect(html).toContain("शिक्षा");expect(html).toContain("Zentara Labs Pvt Ltd");
 expect(html).toContain(content.message);expect(html).toContain(content.actionLabel);expect(html).toContain("48 hours");
 expect(html).toContain("single-use");expect(html).toContain("If you weren't expecting this email");
 expect(html).toContain(`href="${link.href}"`);expect(html).toContain(link.href);
 expect(html.match(/href=/g)).toHaveLength(1);expect(html).not.toMatch(/<img\b|<script\b|<iframe\b|url\(/i);
});
it("escapes HTML and attribute content; refuses active-content schemes",()=>{
 const html=renderStaffAccountHtml({...content,subject:'<script>alert(1)</script>',message:'<img src=x onerror=alert(1)>',actionLabel:'"click"',link:new URL('https://school.zentaralabs.com/reset-password#token=abc&other=def')});
 expect(html).not.toMatch(/<script|<img/);expect(html).toContain('&lt;script&gt;');expect(html).toContain('&quot;click&quot;');expect(html).toContain('abc&amp;other=def');
 expect(()=>renderStaffAccountHtml({...content,link:new URL('javascript:alert(1)')})).toThrow('Invalid staff account link origin');
});
it("sends the unchanged plain text and branded HTML together through the existing transport",async()=>{
 const fetchMock=jest.spyOn(global,'fetch').mockResolvedValue({ok:true} as Response);
 try{const text=`Set up your account.\n\n${link.href}\n\nExpires in 48 hours.`;const html=renderStaffAccountHtml(content);await sendStaffAccountEmail('synthetic@example.test',content.subject,text,html);
 const [url,options]=fetchMock.mock.calls[0];expect(url).toBe('https://api.resend.com/emails');expect(JSON.parse(String(options?.body))).toMatchObject({to:['synthetic@example.test'],subject:content.subject,text,html});expect(fetchMock.mock.calls).toHaveLength(1);
 }finally{fetchMock.mockRestore()}
});
