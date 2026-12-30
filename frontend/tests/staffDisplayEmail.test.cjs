const {test}=require('node:test');const assert=require('node:assert/strict');
const {loginEmailOf,staffDisplayEmail}=require('../src/features/staff/staffDisplayEmail.ts');
test('inactive account display removes only its own exact marker, including old repeats',()=>{
 const u={id:'u1',email:'deleted_u1_deleted_u1_st@d.test',isActive:false};
 assert.equal(loginEmailOf(u),'st@d.test');
 assert.equal(staffDisplayEmail({...u,email:'deleted_u2_st@d.test'}),'deleted_u2_st@d.test');
 assert.equal(staffDisplayEmail({...u,isActive:true}),u.email);
 assert.equal(staffDisplayEmail({...u,email:'deleted_u1_'}),'Inactive account');
 assert.equal(staffDisplayEmail({...u,email:'accountant@d.test'}),'accountant@d.test');
 assert.equal(staffDisplayEmail(null,'teacher@d.test'),'teacher@d.test');
});
