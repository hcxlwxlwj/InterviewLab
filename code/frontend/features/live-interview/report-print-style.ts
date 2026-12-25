export const reportPrintStyle = `
@page {
 size: A4; margin: 16mm 16mm 17mm;
 @top-left { content: "InterviewLab    /    面试练习室"; font: 8pt sans-serif; color:#69758b; }
 @top-right { content:"面试复盘报告"; font: 8pt sans-serif; color:#69758b; }
 @bottom-left { content:"个人练习记录    ·    请妥善保存"; font: 8pt sans-serif; color:#69758b; }
 @bottom-right { content:counter(page) "   /   " counter(pages); font: 8pt sans-serif; color:#69758b; }
}
* { box-sizing:border-box; print-color-adjust:exact; -webkit-print-color-adjust:exact }
body { margin:0; color:#25324c; font:10pt/1.65 "PingFang SC","Microsoft YaHei",sans-serif; font-variant-numeric:tabular-nums; overflow-wrap:anywhere }
header {display:flex; align-items:center; justify-content:space-between; gap:6mm; padding:6mm; background:#23365c; color:white; border-radius:4mm; border-top:1.5mm solid #f59364 }
header small {color:#ffca9d; font-weight:600; letter-spacing:1pt}
h1 {font-size:20pt;line-height:1.35;margin:2mm 0}
time {font-size:9pt;color:#d2deef}
.score {text-align:center;flex:none;font-size:9pt;min-width:32mm;border-left:1px solid #667699;padding-left:6mm}
.score b {display:block;font-size:29pt;line-height:1.25;color:#ffbd90}
h2,h3,h4 {break-after:avoid;line-height:1.45;color:#20355a}
h2 {font-size:14pt;border-left:3pt solid #eb885a;padding-left:3mm;margin:6mm 0 3mm}
h3 {font-size:11.5pt;margin:4mm 0 2mm}
h4 {color:#166863;font-size:10pt;margin:3mm 0 1mm}
p,ul {margin:1.5mm 0} ul {padding-left:5mm}
p,li,blockquote,.answer {white-space:pre-wrap;orphans:2;widows:2}
blockquote {font-size:9pt;line-height:1.55;margin:1mm 0 2mm;padding:1.5mm 3mm;color:#465973;border-left:2pt solid #80bbb6;background:#f4f8fa}
article, tr, .note, .stats, .goal, .improvement, section {break-inside:avoid}
article>p {font-weight:600;break-after:avoid}
.stats {display:flex;justify-content:space-between;border-bottom:1px solid #d8dfe7;padding:3mm 1mm;font-size:9pt;color:#546782}
.stats b {font-size:12pt;color:#146863;margin-left:2mm}
.note,.goal {padding:2.5mm 3.5mm;background:#eef7f5;border-radius:2mm;color:#235857;margin:3mm 0;font-size:9pt}
.note p {margin:0.7mm 0}
table {border-collapse:collapse;width:100%;font-size:9pt}
th,td {padding:1.8mm 2mm;text-align:left;border-bottom:1px solid #dde4ed;vertical-align:top}
th {color:#324769;background:#edf2f8}
td:first-child {font-weight:600;white-space:nowrap}
td:nth-child(2),td:nth-child(3) {white-space:nowrap}
.summary td {vertical-align:middle}
.summary td:last-child {text-align:right;color:#166863;font-weight:600}
.summary th:last-child {text-align:right}
.muted,footer {font-size:8.8pt;color:#576980}
.bar {width:38mm;height:2mm;vertical-align:middle}
.answer {border:1px solid #dce4ed;padding:3mm;background:#f8fafc;border-radius:2mm}
.chapter {break-before:page;margin-top:0}
section {border-top:1px solid #cad5e4;margin-top:4mm;padding-top:1mm}
section h3 {margin:2mm 0}
footer {margin-top:6mm;padding-top:3mm;border-top:1px solid #dde4ed}
`;
