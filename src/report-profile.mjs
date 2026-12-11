// Public profile. Private deployments can substitute a form supplied by the club.
export const reportProfile = {
  key: "generic-v1",
  group: "",
  clubTitle: "課外活動届",
  front: `<section class="paper official"><h1>課外活動届</h1><p class="issued">提出日　{{DATE}}</p>
    <table class="keyvals"><tbody>
    <tr><th>団体名</th><td>{{GROUP}}</td></tr><tr><th>届け出者</th><td>{{APPLICANT}}　{{APPLICANT_NO}}　{{APPLICANT_PHONE}}</td></tr>
    <tr><th>責任者</th><td>{{RESPONSIBLE}}　{{RESPONSIBLE_NO}}</td></tr><tr><th>活動名</th><td>{{TITLE}}</td></tr>
    <tr><th>活動概要</th><td>{{DETAILS}}</td></tr><tr><th>参加者</th><td>別紙参照　{{COUNT}} 名</td></tr>
    </tbody></table><p class="advisor">確認者　　　　　　　　　　　　　　　　　　</p></section>`,
};
