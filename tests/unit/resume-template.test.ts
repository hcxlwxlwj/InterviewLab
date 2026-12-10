import test from 'node:test';
import assert from 'node:assert/strict';
import {extractResumeTemplate} from '../../code/core_engine/src/resume-template';
test('resume import separates explicit sections and leaves absent facts blank',()=>{
 const value=extractResumeTemplate('姓名：示例同学\n邮箱：sample@example.com\n教育背景\n示例大学 软件工程\n专业技能\nTypeScript PostgreSQL\n项目经历\n课程项目：负责账号功能\n实习经历\n无');
 assert.equal(value.full_name,'示例同学');assert.equal(value.email,'sample@example.com');assert.equal(value.phone,'');assert.match(value.education,/示例大学/);assert.match(value.projects,/负责账号/);assert.doesNotMatch(value.projects,/TypeScript/);
});

test('body keywords do not become headings and blank lines separate records', () => {
 const value = extractResumeTemplate('项目经历\n项目名称：校园服务\n负责项目开发与专业技能培训\n\n项目名称：课程平台\n完成账号模块');
 assert.match(value.projects, /负责项目开发与专业技能培训/);
 assert.match(value.projects, /\n\n项目名称：课程平台/);
 assert.equal(value.skills, '');
});

test('English and decorated headings retain their correct sections', () => {
 const value = extractResumeTemplate('【Education】\nExample University\nTechnical Skills\nTypeScript\nProject Experience\n项目名称：A\n负责接口\n项目名称：B\n负责测试\n求职意向\n后端开发');
 assert.match(value.education, /Example University/);
 assert.equal(value.skills, 'TypeScript');
 assert.match(value.projects, /\n\n项目名称：B/);
 assert.doesNotMatch(value.projects, /后端开发/);
});

test('visual PDF rows separate dated projects and academic resume headings',()=>{
 const value=extractResumeTemplate('测 试 者 个人简历\n教育背景\n2020-09 ~ 2024-06 示例大学\n主修课程：算法\n专业能力\nPython\n项目经验\n2023-01 ~ 至今 项目甲\n负责开发\n2022-01 ~ 2022-12 项目乙\n负责测试\n获得奖项\n奖学金\n任职经历\n2022-01 ~ 至今 班长');
 assert.equal(value.full_name,'测试者');
 assert.equal(value.skills,'Python');
 assert.equal(value.projects.split(/\n\s*\n/).length,2);
 assert.match(value.awards,/奖学金/);
 assert.doesNotMatch(value.projects,/班长/);
});
