// Integration interfaces (spec section 7). Real adapters must implement the same methods and
// pass test/contracts.test.js. All methods are async.
//
// @typedef {{id:string, task:string|{sw:string,en:string}, taskType:string, farmerIds:string[], due:string, weight:number, status:'open'|'done'|'partly_done'|'not_done'}} PlanItem
// @typedef {{glId:string, week:string, approvedAt:string, updatedAt:string, items:PlanItem[]}} WeeklyPlan
//
// WorkplanService   getWeeklyPlan(glId, week) -> WeeklyPlan
//                   submitCompletion({glId, week, itemId, status, note?, hasPhoto, at, key}) -> {accepted:true}
// GroupDataService  getGroup(groupId) -> {group:{id,name,region,glId}, members:Member[], updatedAt}
// TaQueueService    submitReport(report) -> {threadId, status:'sent'}
//                   getReplies(threadId) -> {status:'sent'|'seen'|'answered', replies:[{id,text,at,by}], updatedAt}
//                   submitEscalation(case) -> {caseId}
// LearningService   getCatalog(region) -> {version, crops:[{id,name,regions,inRegion,stages:[{id,order,name,lessons:[{id,title,minutes}]}]}]}
//                   getCrop(cropId) -> {id,name,stages:[...with lesson bodies], test:{id,questions}}
//                   submitTestResult(result) -> {accepted:true}
// AdviceService     getAdvice({crop, area, photo, note}) -> {status:'ok', advice:{diagnosis,steps}, contentVersion, confidence} | {status:'no_answer', contentVersion}
// SpeechService     isAvailable() -> boolean; start({lang, onPartial, onFinal, onError}) -> {stop()}   (client side, src/services/speech.js)
// GlRegistry        list() -> Gl[]; get(id) -> Gl|null; findByPhone(phone) -> Gl|null; setStatus(id, status)
//                   Gl = {id, name, phone, arm, taId, groupId, status:'active'|'deactivated'}

export const CONTRACTS = {
  WorkplanService: ['getWeeklyPlan', 'submitCompletion'],
  GroupDataService: ['getGroup'],
  TaQueueService: ['submitReport', 'getReplies', 'submitEscalation'],
  LearningService: ['getCatalog', 'getCrop', 'submitTestResult'],
  AdviceService: ['getAdvice'],
  GlRegistry: ['list', 'get', 'findByPhone', 'setStatus'],
};

export function normalisePhone(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.startsWith('254')) d = '0' + d.slice(3);
  if (d.length === 9 && d[0] === '7') d = '0' + d;
  return d;
}
