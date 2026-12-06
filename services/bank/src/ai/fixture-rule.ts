// MOCK: one explicit rehearsal rule, passed through the normal draft validator and summary.
import type { CallModel } from './rule-draft';
export const FIXTURE_RULE = 'სურსათზე სულ 500 ლარი, ერთ შეკვეთაზე 100 ლარი, გადაჭარბებაზე უარი.';
export const fixtureRuleModel: CallModel = async ({messages}) => ({stop_reason:'tool_use',content:[{
  type:'tool_use',id:'fixture_rule',name:messages[0]?.content.trim()===FIXTURE_RULE?'propose_rule':'ask_clarification',
  input:messages[0]?.content.trim()===FIXTURE_RULE ? {categories:['food'],total_budget_tetri:50000,per_order_max_tetri:10000,over_limit:'decline',expires_in_days:30}
    : {question:'სატესტო რეჟიმში გამოიყენეთ ზუსტი ტექსტი: '+FIXTURE_RULE},
}]});
