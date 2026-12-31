import { formatFeeAmount } from "@/lib/feeAmounts";

export type ClientFeeDocument = {
  title:string; reference:string;
  school:{name:string;address?:string|null;phone?:string|null};
  student:{name:string;className:string;section:string;rollNo?:number|null};
  date:string;period?:string;method?:string|null;dueDate?:string|null;
  lines:{category:string;amount:number;month?:string|null;correction?:boolean}[];
  total:number;totalLabel:string;note:string;
  brand?:{website?:string;phone?:string|null};
};

const W=1240,H=1754,M=82,R=W-M;
const teal="#0f766e",ink="#193a5b",muted="#506174";
const money=(n:number)=>formatFeeAmount(n);
const encoder=new TextEncoder();

// Each A4 page is rendered in the browser to a high-resolution image. Embedding
// the image preserves Unicode text shaping (including Nepali) and requires no
// server, external font requests, third-party document API or PDF dependency.
function imagePdf(images:ArrayBuffer[]) {
  const chunks:ArrayBuffer[]=[];
  let offset=0;
  const offsets=[0];
  function add(bytes:ArrayBuffer){chunks.push(bytes);offset+=bytes.byteLength}
  function text(value:string){add(encoder.encode(value).buffer)}
  function obj(n:number,value:string){offsets[n]=offset;text(n+" 0 obj\n"+value+"\nendobj\n")}
  text("%PDF-1.4\n%Zentara\n");
  obj(1,"<< /Type /Catalog /Pages 2 0 R >>");
  obj(2,"<< /Type /Pages /Count "+images.length+" /Kids ["+images.map((_,i)=>(3+i*3)+" 0 R").join(" ")+"] >>");
  images.forEach((bytes,i)=>{
    const page=3+i*3,img=page+1,contents=page+2;
    obj(page,"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /PageImage "+img+" 0 R >> >> /Contents "+contents+" 0 R >>");
    offsets[img]=offset;
    text(img+" 0 obj\n<< /Type /XObject /Subtype /Image /Width "+W+" /Height "+H+" /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length "+bytes.byteLength+" >>\nstream\n");add(bytes);text("\nendstream\nendobj\n");
    const body="q\n595.28 0 0 841.89 0 0 cm\n/PageImage Do\nQ\n";
    obj(contents,"<< /Length "+encoder.encode(body).byteLength+" >>\nstream\n"+body+"endstream");
  });
  const xref=offset,count=3+images.length*3;
  text("xref\n0 "+count+"\n0000000000 65535 f \n");
  for(let i=1;i<count;i++)text(String(offsets[i]).padStart(10,"0")+" 00000 n \n");
  text("trailer\n<< /Size "+count+" /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF\n");
  return new Blob(chunks,{type:"application/pdf"});
}

export async function createFeeDocumentPdf(doc:ClientFeeDocument):Promise<File> {
  if (!doc.lines||!Number.isFinite(doc.total)||doc.lines.some(l=>!Number.isFinite(l.amount))) throw new Error("Fee document data is incomplete.");
  await document.fonts?.ready;
  const images:ArrayBuffer[]=[];
  const fontFamily='system-ui, Arial, "Noto Sans Devanagari", sans-serif';
  let canvas:HTMLCanvasElement,ctx:CanvasRenderingContext2D,y=0;
  function font(size:number,bold=false){ctx.font=(bold?"700 ":"400 ")+size+"px "+fontFamily}
  function wrap(value:string,width:number):string[]{
    const result:string[]=[];
    for(const paragraph of value.split(/\r?\n/)){
      let line="";
      for(const word of paragraph.split(/\s+/).filter(Boolean)){
        const next=line?line+" "+word:word;
        if(ctx.measureText(next).width<=width){line=next;continue;}
        if(line){result.push(line);line=""}
        if(ctx.measureText(word).width<=width){line=word;continue;}
        const pieces=typeof Intl.Segmenter==="function"?Array.from(new Intl.Segmenter(undefined,{granularity:"grapheme"}).segment(word),s=>s.segment):Array.from(word);
        for(const piece of pieces){
          if(line&&ctx.measureText(line+piece).width>width){result.push(line);line=""}
          line+=piece;
        }
      }
      result.push(line);
    }
    return result;
  }
  function line(value:string,x:number,top:number,color=ink,align:CanvasTextAlign="left"){ctx.fillStyle=color;ctx.textAlign=align;ctx.textBaseline="top";ctx.fillText(value,x,top);ctx.textAlign="left"}
  function text(value:string,x:number,top:number,width:number,size=25,bold=false,color=ink){
    font(size,bold);const rows=wrap(value,width),lh=Math.ceil(size*1.36);
    rows.forEach((row,i)=>line(row,x,top+i*lh,color));return top+rows.length*lh;
  }
  function rect(x:number,top:number,w:number,h:number,color:string){ctx.fillStyle=color;ctx.fillRect(x,top,w,h)}
  function header(){
    canvas=document.createElement("canvas");canvas.width=W;canvas.height=H;
    const context=canvas.getContext("2d");if(!context)throw new Error("PDF generation is unavailable in this browser.");ctx=context;
    rect(0,0,W,H,"#ffffff");rect(M,58,R-M,12,teal);
    y=text(doc.school.name,M,86,R-M,40,true);
    const contact=[doc.school.address,doc.school.phone].filter(Boolean).join(" · ");
    if(contact)y=text(contact,M,y+5,R-M,23,false,muted);
    y=text(doc.title,M,y+19,R-M,33,true,teal);
    y=text("Reference: "+doc.reference+"  ·  Date (BS): "+doc.date,M,y+8,R-M,24,false,muted);
    if(doc.period)y=text("Fee period: "+doc.period,M,y+4,R-M,24);
    if(doc.dueDate)y=text("Due date (BS): "+doc.dueDate,M,y+4,R-M,24,true);
    if(doc.method)y=text("Payment method: "+doc.method,M,y+4,R-M,24);
    y+=18;
    font(30,true);const nl=wrap(doc.student.name,R-M-44);
    font(24);const cl=wrap("Class: "+doc.student.className+" · Section "+doc.student.section+(doc.student.rollNo==null?"":" · Roll "+doc.student.rollNo),R-M-44);
    const studentHeight=24+27+nl.length*41+cl.length*33+26;
    rect(M,y,R-M,studentHeight,"#e8f5f1");rect(M,y,8,studentHeight,teal);
    y=text("STUDENT DETAILS",M+22,y+18,R-M-44,21,true,teal);
    y=text(doc.student.name,M+22,y+4,R-M-44,30,true);
    y=text("Class: "+doc.student.className+" · Section "+doc.student.section+(doc.student.rollNo==null?"":" · Roll "+doc.student.rollNo),M+22,y+4,R-M-44,24);
    y+=29;
    rect(M,y,R-M,53,teal);font(23,true);
    line("Fee particulars",M+15,y+15,"#fff");
    line("Month",M+615,y+15,"#fff");
    line("Amount (Rs)",R-15,y+15,"#fff","right");y+=53;
  }
  async function finish(){
    rect(M,H-118,R-M,1,"#b7cfc9");font(21,true);
    line("Powered by Zentara शिक्षा",M,H-99,teal);
    font(19);
    line((doc.brand?.website??"www.zentaralabs.com").replace(/^https?:\/\//,"")+(doc.brand?.phone?" · "+doc.brand.phone:""),M,H-68,muted);
    line("Page "+(images.length+1),R,H-65,muted,"right");
    const jpeg=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error("PDF rendering failed.")),"image/jpeg",0.93));
    images.push(await jpeg.arrayBuffer());canvas.width=0;canvas.height=0;
  }
  const bottom=H-145;
  header();
  for(const item of doc.lines){
    font(25);
    const label=wrap(item.category+(item.correction?" (reversed)":""),585);
    const month=wrap(item.month??"—",195);
    const rowH=Math.max(label.length,month.length)*34+24;
    if(y+rowH>bottom){await finish();header();font(25)}
    if(y+rowH>bottom)throw new Error("One fee line is too long to fit on an A4 page.");
    label.forEach((v,i)=>line(v,M+15,y+12+i*34));
    month.forEach((v,i)=>line(v,M+615,y+12+i*34,muted));
    font(25,true);line(money(item.amount),R-15,y+12,item.correction?"#9b2c2c":ink,"right");
    y+=rowH;rect(M,y-1,R-M,1,"#dce4e6");
  }
  font(23);const noteHeight=wrap(doc.note,R-M).length*32;
  if(y+105+noteHeight>bottom){await finish();header()}
  y+=18;rect(M,y,R-M,64,teal);font(30,true);
  line(doc.totalLabel,M+18,y+13,"#fff");line("Rs "+money(doc.total),R-18,y+13,"#fff","right");y+=83;
  text(doc.note,M,y,R-M,23,false,muted);
  await finish();
  const name=doc.title.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/-+$/,"")+"-"+doc.reference.replace(/[^a-zA-Z0-9_-]+/g,"-")+".pdf";
  return new File([imagePdf(images)],name,{type:"application/pdf"});
}
