import { previousMonthPeriod, reportRequest } from "../../src/modules/reports/reports.schemas.js";
import { ReportsService } from "../../src/modules/reports/reports.service.js";
import type { AnalyticsRepository } from "../../src/modules/analytics/analytics.repository.js";
import type { AnalyticsService } from "../../src/modules/analytics/analytics.service.js";
import type { ReportsRepository } from "../../src/modules/reports/reports.repository.js";

const actor={userId:1,sessionId:"test",role:"superuser" as const,mustChangePassword:false};
const dashboard=(started:number)=>({
  distribution:[{is_nps:false,score:1,responses:started===120?19:28},{is_nps:false,score:4,responses:started===120?62:50},{is_nps:false,score:5,responses:started===120?19:22},{is_nps:true,score:8,responses:10},{is_nps:true,score:9,responses:10}],
  dailyAnswers:[],shifts:[],unclassifiedCompleted:0,
});

test("validates complete civil months and calculates calendar boundaries",()=>{
  expect(reportRequest.parse({type:"general",from:"2026-11-01",to:"2026-11-30",compareWithPreviousMonth:true})).toMatchObject({compareWithPreviousMonth:true});
  expect(previousMonthPeriod({from:"2026-01-01T03:00:00.000Z",to:"2026-02-01T03:00:00.000Z"})).toEqual({from:"2025-12-01T03:00:00.000Z",to:"2026-01-01T03:00:00.000Z"});
  expect(previousMonthPeriod({from:"2024-03-01T03:00:00.000Z",to:"2024-04-01T03:00:00.000Z"})).toEqual({from:"2024-02-01T03:00:00.000Z",to:"2024-03-01T03:00:00.000Z"});
  expect(()=>reportRequest.parse({type:"general",from:"2026-11-01",to:"2026-11-29",compareWithPreviousMonth:true})).toThrow();
  expect(()=>reportRequest.parse({type:"general",from:"2026-11-01T03:00:00.000Z",to:"2026-12-01T03:00:00.000Z",compareWithPreviousMonth:true})).toThrow();
});

test("reuses report indicators and returns absolute, relative and percentage-point changes",async()=>{
  const reports={
    sectorNames:async()=>[],
    dailySessions:async()=>[],
    questions:async()=>[],
    ombudsman:async()=>({total:0,resolved:0,pending:0,resolutionPercentage:null,byType:[],byStatus:[],bySector:[],daily:[]}),
  } as unknown as ReportsRepository;
  const analytics={
    heatmap:async(_actor:unknown,range:{from:string})=>range.from.includes("2026-11")?[{sectorId:1,started:120,completed:100,satisfactionMean:4.5,npsMean:8,npsScore:0,positivePercentage:81,npsResponses:20}]:[{sectorId:1,started:100,completed:80,satisfactionMean:4,npsMean:7,npsScore:0,positivePercentage:72,npsResponses:20}],
    dashboard:async(_actor:unknown,range:{from:string})=>range.from.includes("2026-11")?dashboard(120):dashboard(100),
    criticalQuestions:async()=>({items:[]}),
  } as unknown as AnalyticsService;
  const repository={sectorIds:async()=>[1]} as unknown as AnalyticsRepository;
  const service=new ReportsService(reports,analytics,repository);
  const input=reportRequest.parse({type:"general",from:"2026-11-01",to:"2026-11-30",compareWithPreviousMonth:true});
  const result=await service.preview(actor,input);
  expect(result.comparison).toMatchObject({kind:"previous_month",previousPeriod:{from:"2026-10-01T03:00:00.000Z",to:"2026-11-01T03:00:00.000Z"},previousIndicators:{started:100,completed:80,completionRate:80}});
  expect(result.comparison?.changes.started).toEqual({absolute:20,relativePercent:20});
  expect(result.comparison?.changes.completionRate?.unit).toBe("percentage_points");
  expect(result.comparison?.changes.completionRate?.absolute).toBeCloseTo(3.3333333333);
  expect(result.comparison?.changes.positivePercentage).toEqual({absolute:9,unit:"percentage_points"});
});

