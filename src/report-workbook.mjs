/* Open XML with text-only cells. The package is created with Web standard APIs. */
export const excelMime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const versionSlot = "<?club-report-version?>";
const sheetNs = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const relNs = "http://schemas.openxmlformats.org/package/2006/relationships";
const typesNs = "http://schemas.openxmlformats.org/package/2006/content-types";
const xmlHeader = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const enc = new TextEncoder();

function x(value) {
  return String(value ?? "").replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g,"�")
    .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}
function c(ref,text,style = 0) {
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${x(text)}</t></is></c>`;
}
function row(n,cells,height) {
  return `<row r="${n}" ht="${height}" customHeight="1">${cells}</row>`;
}
function table(title,subtitle,head,values,styles,withVersion=true) {
  const lines = [row(1,c("A1",title,styles.text),32)];
  const subCell = c("A2",subtitle,styles.text).replace('<t xml:space="preserve">', '<t xml:space="preserve">'+(withVersion ? "第"+versionSlot+"版　" : ""));
  lines.push(row(2,subCell,30),row(4,c("A4",head[0],styles.box)+c("B4",head[1],styles.box),22));
  values.forEach(([label,v],i)=>lines.push(row(i+5,c("A"+(i+5),label,styles.box)+c("B"+(i+5),v,styles.box),Math.max(24, 20*Math.ceil(Array.from(String(v)).length/24)))));
  const last=values.length+4;
  return { area:"$A$1:$B$"+last, titles:true,
    text:`<worksheet xmlns="${sheetNs}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:B${last}"/>
      <sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="20"/>
      <cols><col min="1" max="1" width="16" customWidth="1"/><col min="2" max="2" width="68" customWidth="1"/></cols>
      <sheetData>${lines.join("")}</sheetData><mergeCells count="2"><mergeCell ref="A1:B1"/><mergeCell ref="A2:B2"/></mergeCells>
      <printOptions horizontalCentered="1"/><pageMargins left=".7" right=".7" top=".7" bottom=".7" header=".3" footer=".3"/>
      <pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/></worksheet>` };
}
const genericStyles=`<styleSheet xmlns="${sheetNs}"><fonts count="1"><font><name val="Yu Gothic"/><sz val="11"/></font></fonts>
  <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
  <borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf></cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

export function makeExcelParts(f,profile) {
  const custom=profile.excel;
  const st=custom ? custom.annexStyles : {text:0,box:1};
  const long=f.title.length>32 || f.details.some(([,v])=>v.length>30 || v.includes("\n"));
  const subject=(f.issues.length ? "【下書き】" : "")+(f.title.length>32 ? "活動事項別紙を参照" : f.title);
  const details=(long ? "詳しい活動内容は活動事項別紙を参照。" : f.details.map(([k,v])=>k+"　"+v).join("\n"))+
    `\n参加者　別紙参照（${f.names.length} 名）`;
  let main;
  if (custom) {
    const fill={DATE:f.date,GROUP:f.group,APPLICANT:f.applicant,APPLICANT_NO:f.applicantNo,APPLICANT_PHONE:f.phone,
      RESPONSIBLE:f.responsible,RESPONSIBLE_NO:f.responsibleNo,TITLE:subject,DETAILS:details};
    main={area:"$A$1:$G$32",titles:false,text:custom.sheet.replace(/\{\{([A-Z_]+)\}\}/g,(_,k)=>x(fill[k]))};
  } else {
    main=table(profile.clubTitle,f.date,["項目","記載内容"],[
      ["団体名",f.group],["届け出者",f.applicant],["学籍番号",f.applicantNo],["連絡先",f.phone],
      ["責任者",f.responsible],["責任者学籍番号",f.responsibleNo],["活動名",subject],
      ...(long ? [["活動内容","活動事項別紙を参照"]] : f.details),["参加者",`別紙参照（${f.names.length} 名）`]
    ],st);
  }
  const sheets=[[custom ? custom.name : "活動届",main],["参加者別紙",table("課外活動届　参加者別紙",f.date,
    ["番号","氏名"],f.names.map((v,i)=>[String(i+1),v]),st)]];
  if (long || f.issues.length) {
    const entries=long ? [["活動名",f.title],...f.details] : [];
    for (const issue of f.issues) entries.push(["下書きの確認",issue]);
    const lines=[];
    for(const [k,v] of entries) {
      let first=true;
      for(const line of v.split(/\r?\n/)) {
        const cp=Array.from(line);
        for(let i=0;i<Math.max(1,cp.length);i+=28) {
          lines.push([first?k:"",cp.slice(i,i+28).join("")]);first=false;
        }
      }
    }
    sheets.push(["活動事項別紙",table("課外活動届　活動事項・確認",f.date,["項目","記載内容"],lines,st)]);
  }
  const mime="application/vnd.openxmlformats-officedocument.spreadsheetml.";
  let content=`<Types xmlns="${typesNs}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${mime}sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${mime}styles+xml"/>`;
  let relationships=`<Relationships xmlns="${relNs}"><Relationship Id="styles" Type="${office}/styles" Target="styles.xml"/>`;
  let view="",names="";
  const files=[["_rels/.rels",`<Relationships xmlns="${relNs}"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/styles.xml",custom ? custom.styles : genericStyles]];
  for(const [idx,[name,s]] of sheets.entries()) {
    const i=idx+1;
    view+=`<sheet name="${x(name)}" sheetId="${i}" r:id="rId${i}"/>`;
    names+=`<definedName name="_xlnm.Print_Area" localSheetId="${idx}">'${x(name)}'!${s.area}</definedName>`;
    if(s.titles) names+=`<definedName name="_xlnm.Print_Titles" localSheetId="${idx}">'${x(name)}'!$1:$4</definedName>`;
    relationships+=`<Relationship Id="rId${i}" Type="${office}/worksheet" Target="worksheets/sheet${i}.xml"/>`;
    content+=`<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="${mime}worksheet+xml"/>`;
    files.push([`xl/worksheets/sheet${i}.xml`,s.text]);
  }
  files.push(["xl/workbook.xml",`<workbook xmlns="${sheetNs}" xmlns:r="${office}"><bookViews><workbookView/></bookViews><sheets>${view}</sheets><definedNames>${names}</definedNames></workbook>`],
    ["[Content_Types].xml",content+"</Types>"],["xl/_rels/workbook.xml.rels",relationships+"</Relationships>"]);
  return files;
}

const crcTable=new Uint32Array(256);
for(let i=0;i<256;i++){let n=i;for(let b=0;b<8;b++)n=(n>>>1)^((n&1) ? 0xEDB88320 : 0);crcTable[i]=n>>>0;}
function crc32(bytes){let crc=0xFFFFFFFF;for(const b of bytes)crc=(crc>>>8)^crcTable[(crc^b)&255];return (crc^0xFFFFFFFF)>>>0;}
function words(values) {
  const b=new Uint8Array(values.reduce((n,[width])=>n+width,0));const view=new DataView(b.buffer);
  let off=0;for(const [width,v] of values){if(width===2)view.setUint16(off,v,true);else view.setUint32(off,v,true);off+=width;}return b;
}
function join(parts){const bytes=new Uint8Array(parts.reduce((a,b)=>a+b.length,0));let at=0;for(const p of parts){bytes.set(p,at);at+=p.length;}return bytes;}
export function zipExcel(files,version) {
  const chunks=[],directory=[];let offset=0;
  for(const [path,xml] of files){
    const name=enc.encode(path),data=enc.encode(xmlHeader+xml.replaceAll(versionSlot,String(version)));
    const common=[[2,20],[2,0x800],[2,0],[2,0],[2,0x21],[4,crc32(data)],[4,data.length],[4,data.length],[2,name.length],[2,0]];
    const header=words([[4,0x04034b50],...common]);chunks.push(header,name,data);
    directory.push(words([[4,0x02014b50],[2,20],...common,[2,0],[2,0],[2,0],[4,0],[4,offset]]),name);
    offset+=header.length+name.length+data.length;
  }
  const center=join(directory);
  return join([...chunks,center,words([[4,0x06054b50],[2,0],[2,0],[2,files.length],[2,files.length],[4,center.length],[4,offset],[2,0]])]);
}
