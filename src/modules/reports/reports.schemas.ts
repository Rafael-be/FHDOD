import { z } from "zod";

const id = z.number().int().positive().max(2147483647);
const dateInput = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);
const base = z.strictObject({
  type: z.enum(["general", "sector", "questions", "ombudsman"]),
  from: dateInput.optional(),
  to: dateInput.optional(),
  sectorId: id.nullish(),
  compareWithPreviousMonth: z.boolean().optional(),
});
const localParts = new Intl.DateTimeFormat("en-US", {timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
function saoPauloParts(instant:Date) {
  const parts=Object.fromEntries(localParts.formatToParts(instant).map(part=>[part.type,part.value]));
  return {year:Number(parts.year),month:Number(parts.month),day:Number(parts.day),hour:Number(parts.hour),minute:Number(parts.minute),second:Number(parts.second)};
}
function dayString(instant:Date):string {
  const p=saoPauloParts(instant);
  return `${p.year}-${String(p.month).padStart(2,"0")}-${String(p.day).padStart(2,"0")}`;
}
function nextDay(day:string):string {
  const instant=new Date(`${day}T00:00:00Z`);
  instant.setUTCDate(instant.getUTCDate()+1);
  return instant.toISOString().slice(0,10);
}
function zonedStart(day:string):string {
  const target=Date.parse(`${day}T00:00:00Z`);
  let instant=target;
  for(let i=0;i<3;i++){
    const p=saoPauloParts(new Date(instant));
    const local=Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second);
    instant=target-(local-instant);
  }
  return new Date(instant).toISOString();
}
const dateOnly=(value:string)=>/^\d{4}-\d{2}-\d{2}$/.test(value);
function calendarParts(day:string) {
  const [year,month,date]=day.split("-").map(Number) as [number,number,number];
  return {year,month,date};
}
function daysInMonth(year:number,month:number):number { return new Date(Date.UTC(year,month,0)).getUTCDate(); }
function isCompleteCalendarMonth(from:string,to:string):boolean {
  if(!dateOnly(from)||!dateOnly(to))return false;
  const start=calendarParts(from),end=calendarParts(to);
  return start.date===1 && start.year===end.year && start.month===end.month && end.date===daysInMonth(start.year,start.month);
}
function normalize<T extends {from?:string;to?:string}>(value:T):T & {from:string;to:string} {
  const today=dayString(new Date());
  const first=new Date(`${today}T00:00:00Z`);first.setUTCDate(first.getUTCDate()-29);
  const defaultFrom=first.toISOString().slice(0,10);
  const from=value.from??defaultFrom,to=value.to??today;
  return {...value,from:dateOnly(from)?zonedStart(from):from,to:dateOnly(to)?zonedStart(nextDay(to)):to};
}
function validate(value:{type:string;from?:string;to?:string;sectorId?:number|null},context:z.RefinementCtx) {
  if ((value.from===undefined)!==(value.to===undefined)) context.addIssue({code:"custom",path:[value.from===undefined?"from":"to"],message:"Informe as duas datas ou nenhuma."});
  if (value.type==="sector" && value.sectorId==null) context.addIssue({code:"custom",path:["sectorId"],message:"Informe o setor."});
  const comparison=(value as {compareWithPreviousMonth?:boolean}).compareWithPreviousMonth===true;
  if(comparison && (!value.from||!value.to||!isCompleteCalendarMonth(value.from,value.to)))
    context.addIssue({code:"custom",path:["compareWithPreviousMonth"],message:"A compara\\u00e7\\u00e3o exige from e to em YYYY-MM-DD representando um m\\u00eas civil completo."});
  if (value.from!==undefined && value.to!==undefined) {
    const normalized=normalize(value);
    const duration=Date.parse(normalized.to)-Date.parse(normalized.from);
    const calendarDays=dateOnly(value.from)&&dateOnly(value.to)
      ? (Date.parse(`${value.to}T00:00:00Z`)-Date.parse(`${value.from}T00:00:00Z`))/86400000+1:null;
    if (duration<=0 || (calendarDays===null?duration>366*86400000:calendarDays>366))
      context.addIssue({code:"custom",path:["to"],message:"Informe um período crescente de no máximo 366 dias."});
  }
}
export const reportRequest=base.superRefine(validate).transform(normalize);
export const downloadRequest=base.safeExtend({format:z.enum(["pdf","xlsx"])}).superRefine(validate).transform(normalize);
export const previewJobRequest=reportRequest.transform(input=>({...input,format:"json" as const}));
export type ReportRequest=z.output<typeof reportRequest>;

export function previousMonthPeriod(input:Pick<ReportRequest,"from"|"to">):{from:string;to:string} {
  const from=saoPauloParts(new Date(input.from));
  const previousYear=from.month===1?from.year-1:from.year;
  const previousMonth=from.month===1?12:from.month-1;
  const previousFrom=`${previousYear}-${String(previousMonth).padStart(2,"0")}-01`;
  const currentFrom=`${from.year}-${String(from.month).padStart(2,"0")}-01`;
  return {from:zonedStart(previousFrom),to:zonedStart(currentFrom)};
}

export function isCurrentMonth(input:Pick<ReportRequest,"from">,now=new Date()):boolean {
  const selected=saoPauloParts(new Date(input.from));
  const current=saoPauloParts(now);
  return selected.year===current.year&&selected.month===current.month;
}
