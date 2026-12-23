import type { AuthIdentity } from "../auth/auth.service.js";
import type { AnalyticsService } from "../analytics/analytics.service.js";
import type { AnalyticsRepository } from "../analytics/analytics.repository.js";
import { DomainError } from "../../shared/core.js";
import type { ReportsRepository, ReportQuestion, TicketSummary } from "./reports.repository.js";
import { isCurrentMonth, previousMonthPeriod, type ReportRequest } from "./reports.schemas.js";

const descriptions = {
  general:"Experiência do paciente",sector:"Experiência por setor",questions:"Satisfação por perguntas",ombudsman:"Ouvidoria gerencial",
} as const;
export interface ReportModel {
  type:ReportRequest["type"]; title:string; filters:{from:string;to:string;sectorId:number|null;sectorName:string|null;timeZone:string}; generatedAt:string;
  indicators:Record<string,number|null>; tables:Record<string,Record<string,unknown>[]>; recordCount:number; warnings:string[]; minimumResponses:number;
  comparison?: ReportComparison;
}
export interface ReportComparison {
  kind:"previous_month";
  currentPeriod:{from:string;to:string;partial:boolean};
  previousPeriod:{from:string;to:string};
  previousIndicators:Record<string,number|null>;
  changes:Record<string,{absolute:number|null;relativePercent?:number|null;unit?:"percentage_points"|"value";unavailable?:"current_no_data"|"previous_no_data"}>;
  questions?:{questionId:number;questionVersionId:number;sectorId?:number;text?:string;current:{mean:number|null;responses:number};previous:{mean:number|null;responses:number};changes:Record<string,{absolute:number|null;relativePercent?:number|null;unit?:"value"|"count";unavailable?:"current_no_data"|"previous_no_data"}>}[];
}

const percentageIndicators=new Set(["completionRate","positivePercentage","resolutionPercentage"]);
const numberValue=(value:number|null|undefined):number|null=>typeof value==="number"&&Number.isFinite(value)?value:null;
function indicatorChange(current:number|null,previous:number|null,key:string) {
  const currentNumber=numberValue(current),previousNumber=numberValue(previous);
  if(currentNumber===null||previousNumber===null)
    return {absolute:null, ...(percentageIndicators.has(key)?{unit:"percentage_points" as const}:{relativePercent:null}), ...(currentNumber===null?{unavailable:"current_no_data" as const}:{unavailable:"previous_no_data" as const})};
  const absolute=currentNumber-previousNumber;
  if(percentageIndicators.has(key))return {absolute,unit:"percentage_points" as const};
  if(key.endsWith("Mean"))return {absolute,unit:"value" as const};
  return {absolute,relativePercent:previousNumber===0?null:absolute/previousNumber*100};
}
function questionChange(current:number|null,previous:number|null,key:"mean"|"responses") {
  const change=indicatorChange(current,previous,key);
  return key==="mean"?{...change,unit:"value" as const}:{...change,unit:"count" as const};
}
function buildComparison(current:ReportModel,previous:ReportModel,previousPeriod:{from:string;to:string},partial:boolean):ReportComparison {
  const previousIndicators:Record<string,number|null>={};
  const changes:ReportComparison["changes"]={};
  for(const [key,value] of Object.entries(current.indicators)) {
    const previousValue=previous.indicators[key]??null;
    previousIndicators[key]=previousValue;
    changes[key]=indicatorChange(value,previousValue,key);
  }
  let questions:ReportComparison["questions"];
  if(current.type==="questions"||current.type==="sector") {
    const previousRows=new Map((previous.tables.questions??[]).map(row=>[
      `${String(row.sectorId??"")}:${String(row.questionId)}:${String(row.questionVersionId)}`,
      row,
    ]));
    questions=(current.tables.questions??[]).flatMap(row=>{
      const previousRow=previousRows.get(`${String(row.sectorId??"")}:${String(row.questionId)}:${String(row.questionVersionId)}`);
      if(!previousRow||String(previousRow.text??"")!==String(row.text??""))return [];
      const currentMean=numberValue(row.mean as number|null),previousMean=numberValue(previousRow.mean as number|null);
      const currentResponses=numberValue(row.responses as number|null),previousResponses=numberValue(previousRow.responses as number|null);
      return [{questionId:Number(row.questionId),questionVersionId:Number(row.questionVersionId),...(row.sectorId===undefined?{}:{sectorId:Number(row.sectorId)}),...(row.text===undefined?{}:{text:String(row.text)}),
        current:{mean:currentMean,responses:currentResponses??0},previous:{mean:previousMean,responses:previousResponses??0},
        changes:{mean:questionChange(currentMean,previousMean,"mean"),responses:questionChange(currentResponses,previousResponses,"responses")}}];
    });
  }
  return {kind:"previous_month",currentPeriod:{from:current.filters.from,to:current.filters.to,partial},previousPeriod,previousIndicators,changes,...(questions?{questions}:{})};
}
export class ReportsService {
  constructor(private readonly reports:ReportsRepository,private readonly analytics:AnalyticsService,private readonly analyticsRepository:AnalyticsRepository) {}
  async authorize(actor:AuthIdentity,input:ReportRequest):Promise<void> {
    if (input.type==="ombudsman" && actor.role!=="superuser") throw new DomainError("FORBIDDEN","Acesso à Ouvidoria restrito.",403);
    if (input.type==="general" && input.sectorId) throw new DomainError("VALIDATION_ERROR","Relatório geral não aceita sectorId.",400);
    if (input.sectorId) {
      if (actor.role!=="superuser" && !(await this.analyticsRepository.sectorIds(actor.userId)).includes(input.sectorId))
        throw new DomainError("FORBIDDEN","Setor fora do seu escopo.",403);
      if (!(await this.reports.activeSector(input.sectorId))) throw new DomainError("SECTOR_NOT_FOUND","Setor inexistente ou inativo.",404);
    }
  }
  types(actor:AuthIdentity) {
    return (Object.entries(descriptions) as [ReportRequest["type"],string][])
      .filter(([type]) => type!=="ombudsman" || actor.role==="superuser")
      .map(([type,description])=>({type,description,formats:["pdf","xlsx"],filters:{from:true,to:true,sectorId:type==="sector"?"required":type==="general"?"not_applicable":"optional"}}));
  }
  async preview(actor:AuthIdentity,input:ReportRequest):Promise<ReportModel> {
    if(input.compareWithPreviousMonth!==true)return this.previewBase(actor,input);
    const previousPeriod=previousMonthPeriod(input);
    const [current,previous]=await Promise.all([
      this.previewBase(actor,input),
      this.previewBase(actor,{...input,from:previousPeriod.from,to:previousPeriod.to,compareWithPreviousMonth:false}),
    ]);
    const partial=isCurrentMonth(input);
    if(partial)current.warnings.push("O m\\u00eas selecionado ainda est\\u00e1 em andamento; a compara\\u00e7\\u00e3o considera o per\\u00edodo atual parcial.");
    if(!previous.recordCount)current.warnings.push("O m\\u00eas anterior n\\u00e3o possui observa\\u00e7\\u00f5es; varia\\u00e7\\u00f5es relativas indefinidas foram retornadas como nulas.");
    return {...current,comparison:buildComparison(current,previous,previousPeriod,partial)};
  }

  private async previewBase(actor:AuthIdentity,input:ReportRequest):Promise<ReportModel> {
    if (input.type==="ombudsman" && actor.role!=="superuser") throw new DomainError("FORBIDDEN","Acesso à Ouvidoria restrito.",403);
    if (input.type==="general" && input.sectorId) throw new DomainError("VALIDATION_ERROR","Relatório geral não aceita sectorId.",400);
    const filter={from:input.from,to:input.to,...(input.sectorId?{sectorId:input.sectorId}:{})};
    const warnings:string[]=[];
    const tables:ReportModel["tables"]={};
    const indicators:Record<string,number|null>={};
    const minimumResponses=Number.isSafeInteger(Number(process.env.ANALYTICS_MIN_RESPONSES)) && Number(process.env.ANALYTICS_MIN_RESPONSES)>=1 && Number(process.env.ANALYTICS_MIN_RESPONSES)<=1000
      ? Number(process.env.ANALYTICS_MIN_RESPONSES):5;
    let recordCount:number;
    if (input.type==="ombudsman") {
      const [tickets, names] = await Promise.all([
        this.reports.ombudsman(filter),
        this.analytics.heatmap(actor, filter, true).then(async (sectors) => {
          const rows = await this.reports.sectorNames(sectors.map((row) => row.sectorId));
          return new Map(rows.map((row) => [row.id, row.name]));
        }),
      ]);
      Object.assign(indicators,{total:tickets.total,resolved:tickets.resolved,pending:tickets.pending,resolutionPercentage:tickets.resolutionPercentage,
        complaints:tickets.byType.find(x=>x.ticketType==="complaint")?.tickets??0,
        compliments:tickets.byType.find(x=>x.ticketType==="compliment")?.tickets??0,
        suggestionsOther:tickets.byType.find(x=>x.ticketType==="suggestion_other")?.tickets??0});
      tables.types=tickets.byType;tables.status=tickets.byStatus;tables.sectors=tickets.bySector;tables.evolution=tickets.daily;
      recordCount=tickets.total;
      warnings.push("Agregados não permitem avaliar o desempenho individual de pacientes ou profissionais.");
      return {type:input.type,title:descriptions[input.type],filters:{from:input.from,to:input.to,sectorId:input.sectorId??null,
        sectorName:input.sectorId?names.get(input.sectorId)??null:null,timeZone:"America/Sao_Paulo"},
        generatedAt:new Date().toISOString(),indicators,tables,recordCount,warnings,minimumResponses};
    }

    const [sectors, dashboard, scope] = await Promise.all([
      this.analytics.heatmap(actor, filter, true),
      this.analytics.dashboard(actor, filter, true),
      actor.role === "superuser" ? Promise.resolve(null) : this.analyticsRepository.sectorIds(actor.userId),
    ]);
    const names = await this.reports.sectorNames(sectors.map((row) => row.sectorId));
    const nameById = new Map(names.map((row) => [row.id, row.name]));
    if (input.sectorId && !nameById.has(input.sectorId)) throw new DomainError("SECTOR_NOT_FOUND","Setor inexistente ou inativo.",404);

    const selected = input.sectorId ? sectors.find((row) => row.sectorId === input.sectorId) : undefined;
    const started = sectors.reduce((n, row) => n + row.started, 0);
    const completed = sectors.reduce((n, row) => n + row.completed, 0);
    const common = dashboard.distribution.filter((row) => !row.is_nps);
    const nps = dashboard.distribution.filter((row) => row.is_nps);
    const sum = (rows: typeof common) => rows.reduce((n, row) => n + row.responses, 0);
    const mean = (rows: typeof common) => {
      const count = sum(rows);
      return count ? rows.reduce((n, row) => n + row.score * row.responses, 0) / count : null;
    };
    Object.assign(indicators, {
      started, completed, incomplete: started - completed, completionRate: started ? 100 * completed / started : null,
      satisfactionMean: selected?.satisfactionMean ?? mean(common), npsMean: selected?.npsMean ?? mean(nps), npsResponses: sum(nps),
      positivePercentage: selected?.positivePercentage ?? (sum(common) ? 100 * common.filter((row) => row.score >= 4).reduce((n, row) => n + row.responses, 0) / sum(common) : null),
    });
    tables.distribution = dashboard.distribution.filter((row) => !row.is_nps).map((row) => ({ score: row.score, responses: row.responses }));
    tables.sectors = sectors.map((row) => ({ ...row, sectorName: nameById.get(row.sectorId) ?? "" }));

    const extras: Promise<void>[] = [
      this.reports.dailySessions(filter, scope).then((days) => {
        tables.evolution = days.map((day) => ({
          ...day,
          satisfactionMean: dashboard.dailyAnswers.find((item) => item.day === day.day)?.mean ?? null,
        }));
      }),
    ];
    if (input.type === "general") {
      const shiftCounts = new Map<string, number>();
      for (const shift of dashboard.shifts) shiftCounts.set(shift.name, (shiftCounts.get(shift.name) ?? 0) + shift.completed);
      tables.shifts = [...shiftCounts].map(([name, completedCount]) => ({ name, completed: completedCount }));
      if (dashboard.unclassifiedCompleted) tables.shifts.push({ name: "Não classificado", completed: dashboard.unclassifiedCompleted });
      extras.push(this.analytics.criticalQuestions(actor, filter, 5, true).then((critical) => {
        tables.critical = critical.items.map((item) => ({ ...item }));
      }));
      if (actor.role === "superuser") {
        extras.push(this.reports.ombudsman(filter).then((tickets: TicketSummary) => {
          tables.ombudsman = tickets.byType;
          indicators.ombudsmanTotal = tickets.total;
        }));
      }
    }
    if (input.type === "sector" || input.type === "questions") {
      extras.push(this.reports.questions(filter, scope).then((questions: ReportQuestion[]) => {
        if (questions.length > 5000) throw new DomainError("REPORT_TOO_LARGE", "Há mais de 5.000 perguntas no escopo; reduza o período ou selecione um setor.", 413);
        if (input.type === "sector" && !questions.length) warnings.push("O setor não possui perguntas comuns em formulário vigente.");
        tables.questions = questions.map((q) => ({ ...q, insufficientSample: q.responses < minimumResponses }));
        tables.critical = [...questions]
          .filter((q) => q.responses >= minimumResponses && q.mean !== null)
          .sort((a, b) => a.mean! - b.mean! || b.responses - a.responses)
          .slice(0, 5)
          .map((q) => ({ ...q }));
        if (questions.some((q) => q.responses < minimumResponses)) {
          warnings.push(`Perguntas com menos de ${minimumResponses} respostas têm amostra insuficiente.`);
        }
      }));
    }
    await Promise.all(extras);

    recordCount = started;
    if (!started) warnings.push("Não há pesquisas iniciadas no período selecionado.");
    warnings.push("Agregados não permitem avaliar o desempenho individual de pacientes ou profissionais.");
    return {
      type: input.type, title: descriptions[input.type],
      filters: {
        from: input.from, to: input.to, sectorId: input.sectorId ?? null,
        sectorName: input.sectorId ? nameById.get(input.sectorId) ?? null : null, timeZone: "America/Sao_Paulo",
      },
      generatedAt: new Date().toISOString(), indicators, tables, recordCount, warnings, minimumResponses,
    };
  }
}
