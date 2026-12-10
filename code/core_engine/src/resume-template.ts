export const RESUME_FIELDS = {"full_name": "姓名", "phone": "联系电话", "email": "邮箱", "city": "所在城市", "education": "教育背景", "skills": "专业技能", "projects": "项目经历（职责、行动、技术取舍、结果）", "internships": "实习与工作经历", "awards": "竞赛与荣誉", "summary": "个人优势与自我介绍"} as const;
export type ResumeTemplate = Record<keyof typeof RESUME_FIELDS,string>;
export const emptyResumeTemplate = (): ResumeTemplate => Object.fromEntries(Object.keys(RESUME_FIELDS).map(k=>[k,''])) as ResumeTemplate;
export function extractResumeTemplate(text: string): ResumeTemplate {
 const result = emptyResumeTemplate();
 const normalized = text.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
 result.email = normalized.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)?.[0] ?? '';
 result.phone = normalized.match(/(?<!\d)(?:\+86[ -]?)?1[3-9](?:[ -]?\d){9}(?!\d)/)?.[0] ?? '';
 const sections: [RegExp, keyof ResumeTemplate][] = [
  [/^(教育背景|教育经历|教育信息|学历信息|教育|education(?:background)?)$/i, 'education'],
  [/^(专业能力|专业技能|技术技能|技能清单|技能特长|个人技能|技能|skills|technicalskills)$/i, 'skills'],
  [/^(项目经历|项目经验|项目实践|个人项目|科研经历|项目|projects|projectexperience)$/i, 'projects'],
  [/^(实习经历|工作经历|职业经历|任职经历|工作经验|实习与工作经历|实践经历|实习|experience|workexperience|internships?)$/i, 'internships'],
  [/^(获得奖项|竞赛与荣誉|荣誉奖项|奖励荣誉|证书|资格证书|获奖经历|获奖情况|竞赛经历|荣誉|奖项|awards|honors)$/i, 'awards'],
  [/^(个人优势|自我评价|个人简介|自我介绍|个人总结|summary|profile)$/i, 'summary'],
 ];
 let current: keyof ResumeTemplate | undefined;
 for (const raw of normalized.split('\n')) {
  const line = raw.trim();
  if (!line) {
   if (current && result[current] && !result[current].endsWith('\n')) result[current] += '\n';
   continue;
  }
  const candidate = line.replace(/^[\s•●■◆#一二三四五六七八九十0-9、.（）()]+/, '').trim();
  const colon = candidate.search(/[:：]/);
  const title = (colon < 0 ? candidate : candidate.slice(0, colon)).replace(/[\s【】\[\]—–_-]/g, '');
  const section = sections.find(([pattern]) => pattern.test(title));
  if (section) {
   current = section[1];
   if (result[current].trim()) result[current] = result[current].trimEnd() + '\n';
   const rest = colon < 0 ? '' : candidate.slice(colon + 1).trim();
   if (rest) result[current] += (result[current] ? '\n' : '') + rest;
   continue;
  }
  if (!current && !result.full_name && /^[\u4e00-\u9fff](?:\s*[\u4e00-\u9fff]){1,3}$/.test(line) && !['个人简历','基本信息','个人信息'].includes(line.replace(/\s/g,''))) result.full_name = line.replace(/\s/g,'');
  const headerName = !current && line.match(/^([\u4e00-\u9fff](?:\s*[\u4e00-\u9fff]){1,3})\s+个人简历$/);
  if (headerName) result.full_name = headerName[1].replace(/\s/g,'');
  const name = line.match(/(?:^|[|｜])\s*(?:姓名|名字)\s*[:：]\s*([^|｜,，;；\s]{2,30})/);
  if (name) result.full_name = name[1];
  const city = line.match(/(?:^|[|｜])\s*(?:城市|所在城市|现居地|所在地|现居)\s*[:：]\s*([^|｜;；]{2,40})/);
  if (city) result.city = city[1].trim();
  if (/^(?:基本信息|个人信息|联系方式|求职意向|兴趣爱好|其他信息|自荐信)[:：]?$/.test(candidate)) { current = undefined; continue; }
  if (current && ['projects', 'internships', 'education'].includes(current) && (/^(?:项目名称|公司名称|学校名称)\s*[:：]/.test(line) || /^20\d{2}[-./年]\d{1,2}.*(?:至今|20\d{2})/.test(line)) && result[current].trim()) result[current] = result[current].trimEnd() + '\n';
  if (current) result[current] += (result[current] ? '\n' : '') + line;
 }
 return result;
}
