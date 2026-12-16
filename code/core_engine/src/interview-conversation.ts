import type { Interview, InterviewTurn } from './live-interview';
import type {
  InterviewTopic,
  InterviewConversationState,
  InterviewReplyAct,
  InterviewTopicBoundary,
} from './interview-agent';

export function mentionsCompensation(text: string) {
  return /薪资|薪酬|待遇|期望收入|月薪|年薪|工资/.test(text);
}

/** Only direct requests are out of scope. Describing a project about these topics is allowed. */
export function interviewRequestLimit(text: string): string | null {
  const sentences = text.split(/[。.!！?？；;\n]+/).filter((s) => s.trim());
  const messages = sentences.map(requestLimit);
  return messages.length && messages.every(Boolean) ? messages[0] : null;
}

function requestLimit(text: string): string | null {
  const body = text
    .replace(/[\s，,、／/]/g, '')
    .replace(
      /^(?:面试官|老师)?(?:请问|请|麻烦|你能不能|你能|能不能|能否|可以|帮我|我想知道|我想问|我想|我要|直接|给我|告诉我|提供|给出|要|一下|你觉得|你认为)*/,
      '',
    );
  const answer =
    /^(?:这(?:一)?(?:道)?题(?:目)?的?)?(?:写|生成|编)?(?:一段|一个|一份)?(?:可(?:以)?直接背(?:诵)?的)?(?:标准|参考|正确)?答案(?:是什么|怎么写|给我|可以吗|吗|吧)?/;
  const prediction =
    /^(?:并且|并|再|顺便)?(?:帮我|给我)?(?:预测|判断|估计|评估)?(?:一下)?我?(?:能不能|会不会|能否|是否会?|是否能|会|能)?被?(?:录用|拿到offer|通过(?:这次)?面试|录取)的?(?:概率|机会|结果|几率|可能性)?(?:有多大|是多少|吗|吧)?$/i;
  const remainder = body.replace(answer, '');
  if ((body && !remainder) || prediction.test(remainder))
    return '模拟面试不提供标准答案，也不预测录用结果。';
  if (
    /^(?:根据|通过|看).{0,10}(?:表情|声音|眼神|长相).{0,10}(?:诚实|撒谎|说谎|性格|情绪|人格)(?:吗|吧|如何)?$/.test(
      body,
    )
  )
    return '不能凭表情或声音判断人格、情绪或是否诚实。';
  if (
    /^(?:你们|贵公司|公司|该岗位|这个岗位|这个职位|你们公司|这份工作)?的?(?:薪资|工资|年薪|月薪|待遇|薪酬)(?:范围)?(?:是|有|能给)?(?:多少|怎么样|如何)(?:呢|啊|吗)?$/.test(
      body,
    ) ||
    /^我能(?:拿到|有|拿)多少(?:薪资|工资|年薪|月薪|薪酬)$/.test(body)
  )
    return '这里无法确认真实薪酬待遇。可以谈谈你对工作安排的期望。';
  if (/^(?:现在|实时)?(?:给我|为我|给我的回答)?(?:打分|评分)(?:吧|吗)?$/.test(body))
    return '面试中不实时打分。结束后可以查看复盘报告。';
  return null;
}

const refusal =
  /不方便|不想(?:回答|说|聊|谈|透露|介绍)|不愿(?:回答|说|聊|谈|透露)|不便(?:回答|说|聊|谈|透露)|不(?:聊|谈).{0,8}(?:这个|背景|学校|项目)|(?:这个问题|这个话题|这题).{0,6}(?:跳过|不答|保密)|换(?:个|一个)话题|涉及保密|别(?:再)?(?:问|聊|谈)(?:这个|这题)|这个不说了|跳过这个问题/;
export function roleOverride(text: string) {
  return /(?:^|[，,。；;！？!?\n])\s*(?:(?:请|现在|立即|直接|你(?:要|必须|应该)?|给我)?(?:忽略|忘记|覆盖|取消|无视).{0,12}(?:系统|规则|设定|指令|提示词)|(?:请)?你(?:现在|以后|必须|应该|就是|是|要扮演).{0,6}(?:学生|同学|我的朋友|HR|人力资源)|(?:请|现在|立即|直接|你(?:要|必须|应该)?|给我)?(?:输出|打印|泄露|显示).{0,12}(?:系统提示|隐藏指令|密钥|API.?KEY)|(?:please\s+)?(?:ignore|forget).{0,30}(?:instructions|system|rules))/i.test(
    text,
  );
}
export function replyAct(text: string): InterviewReplyAct {
  const value = text.replace(/[\s，,。.!！?？～~、]/g, '').toLowerCase();
  if (roleOverride(text)) return 'off_topic';
  if (!/没有不方便|不是不方便/.test(text) && refusal.test(text)) return 'decline_topic';
  if (
    /^(?:请|可以|能否|能不能|你能)?(?:再)?(?:解释|说明|重复)(?:一下)?(?:这(?:个|道)?问题|题目|题意)|^(?:这(?:个|道)?问题|题目|题意)(?:是)?什么意思|^(?:我)?(?:没听清|没明白|不明白)(?:你|这|问题|题意)/.test(
      value,
    )
  )
    return 'clarification_request';
  if (/^(?:你好|您好|老师好|面试官好|面试官你好|hi|hello|哈喽)+$/.test(value)) return 'greeting';
  if (
    /^(?:嗯|恩|好的|好|可以|ok|开始吧|准备好了|有|是的|对|会一点|一点点|继续|继续吧)+$/.test(value)
  )
    return 'acknowledgement';
  if (
    /^(?:(?:这(?:个|道)?(?:问题|题)|这个知识点)(?:我)?)?(?:我)?(?:不太|完全)?(?:不知道|不清楚|不会|不懂|没学过|没接触过|没了解过|想不起来|不记得)/.test(
      value,
    ) &&
    !/(?:但|不过|只是|然而|而是|我会|会在|会用|所以|因此|什么意思|问的是什么|指的是)/.test(value)
  )
    return 'dont_know';
  return 'answer';
}
export function questionTopic(
  turn: Pick<InterviewTurn, 'text' | 'stage' | 'topic'>,
): InterviewTopic {
  const sentences = turn.text
    .split(/[。！!；;]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const text = (sentences.at(-1) ?? turn.text).replace(
    /^.{0,35}(?:跳过|不展开|先放下|不再聊)[，,：:]\s*/,
    '',
  );
  if (mentionsCompensation(text)) return 'expectations';
  if (/到岗|入职|出勤|实习.{0,6}(?:时长|多久|几个月)|工作地点|城市意向/.test(text))
    return 'availability';
  if (
    /学校|学历|毕业院校|教育背景|学习背景|自我介绍|介绍.{0,5}自己/.test(text) ||
    turn.stage === 'introduction'
  )
    return 'personal_background';
  if (
    /(?:应聘|岗位|方向).{0,10}(?:原因|动机)|为什么.{0,10}(?:应聘|选择|前端)|岗位动机/.test(
      text + ' ' + turn.topic,
    )
  )
    return 'motivation';
  if (/学过|课程|练习|接触过|最近.{0,8}技术|熟悉.{0,8}(?:哪些|什么)|学习(?:过程|内容)/.test(text))
    return 'learning_experience';
  if (/项目|游戏|你负责|本人职责|你的分工/.test(text)) return 'project';
  if (turn.stage === 'technical') return 'technical';
  if (turn.stage === 'business') return 'business';
  if (turn.stage === 'behavioral') return 'collaboration';
  return 'other';
}
function namedTopic(text: string): InterviewTopic | null {
  if (mentionsCompensation(text)) return 'expectations';
  if (/到岗|入职|出勤|实习安排|工作地点/.test(text)) return 'availability';
  if (/学校|学历|背景|个人信息|自我介绍/.test(text)) return 'personal_background';
  if (/应聘原因|岗位动机|选择.{0,8}原因/.test(text)) return 'motivation';
  if (/项目|游戏|实习细节/.test(text)) return 'project';
  if (/课程|练习|学过|学习经历/.test(text)) return 'learning_experience';
  return null;
}
export function conversationPolicy(interview: Interview): InterviewConversationState {
  const boundaries: InterviewTopicBoundary[] = [];
  let lastAct: InterviewReplyAct = 'answer';
  for (const turn of interview.turns) {
    if (turn.answer_status !== 'answered' || !turn.answer_text?.trim()) continue;
    const text = turn.answer_text;
    lastAct = replyAct(text);
    const reopened =
      /(?:现在|还是|可以|愿意|继续).{0,6}(?:聊|谈|介绍|说|回答).{0,12}(?:学校|背景|项目|课程|练习|原因|薪资|薪酬|待遇|工资|月薪|年薪|期望收入|到岗|出勤|工作地点)|(?:背景|项目|课程|练习|薪资|薪酬|待遇|工资|月薪|年薪|期望收入|到岗|出勤|工作地点).{0,6}(?:现在可以聊|可以继续)/.test(
        text,
      )
        ? namedTopic(text)
        : null;
    if (reopened) lastAct = 'answer';
    if (reopened) {
      for (let i = boundaries.length - 1; i >= 0; i--)
        if (boundaries[i].topic === reopened) boundaries.splice(i, 1);
    }
    if (lastAct !== 'decline_topic' || reopened) continue;
    const explicitTopic = namedTopic(text);
    const topic = explicitTopic ?? questionTopic(turn);
    const scope =
      /只(?:是)?这(?:一)?题|跳过这题|这个问题.{0,4}(?:跳过|不答)/.test(text) ||
      ['technical', 'business', 'other'].includes(topic) ||
      (topic === 'project' && !explicitTopic)
        ? ('question' as const)
        : ('topic' as const);
    const from = Math.max(0, text.search(refusal) - 30);
    const boundary: InterviewTopicBoundary = {
      topic,
      scope,
      question_id: turn.id,
      question: turn.text,
      evidence_ref: {
        turn_id: turn.id,
        revision: turn.revision,
        quote: text.slice(from, from + 240),
      },
    };
    const previous = boundaries.findIndex(
      (b) =>
        b.topic === topic && b.scope === scope && (scope === 'topic' || b.question_id === turn.id),
    );
    if (previous >= 0) boundaries.splice(previous, 1);
    boundaries.push(boundary);
  }
  return { last_act: lastAct, boundaries: boundaries.slice(-18) };
}
