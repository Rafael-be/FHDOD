import { z } from "zod";
import type postgres from "postgres";
import { DomainError } from "../../shared/core.js";
import type { AnalyticsRepository } from "./analytics.repository.js";

const unique = (items: readonly unknown[]) => new Set(items).size === items.length;
export const tvSettings = z.strictObject({
  indicators: z.array(z.enum(["completionRate", "nps", "npsGroups"])).max(3).refine(unique),
  sectorIds: z.array(z.number().int().positive().max(2147483647)).max(200).refine(unique),
  periodDays: z.number().int().min(1).max(90),
  refreshSeconds: z.number().int().min(30).max(3600),
}).refine(settings => !settings.indicators.length || settings.sectorIds.length > 0, {
  message: "Selecione ao menos um setor para publicar indicadores.", path: ["sectorIds"],
});
type Settings = z.infer<typeof tvSettings>;
const nullablePercentage = z.number().int().min(0).max(100).nullable();
const availability = z.enum(["available", "no_data", "privacy_suppressed"]);
const wallValues = z.strictObject({
  completionRate: nullablePercentage,
  nps: z.number().int().min(-100).max(100).nullable(),
  npsGroups: z.strictObject({
    promoters: z.number().int().min(0).max(100),
    passives: z.number().int().min(0).max(100),
    detractors: z.number().int().min(0).max(100),
  }).nullable(),
  availability: z.strictObject({
    completionRate: availability, nps: availability, npsGroups: availability,
  }),
}).refine(metrics => (["completionRate", "nps", "npsGroups"] as const).every(id =>
  (metrics[id] !== null) === (metrics.availability[id] === "available")), {
  message: "Disponibilidade inconsistente dos indicadores.",
});

const hospitalDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo", dateStyle: "short" });

export class TvWallService {
  private readonly cache = new Map<string, { until: number; values: ReturnType<AnalyticsRepository["wallMetrics"]> }>();
  private readonly subscribers = new Set<() => void>();
  private listener?: Promise<{ unlisten(): Promise<void> }>;
  private debounce?: ReturnType<typeof setTimeout>;
  constructor(private readonly sql: postgres.Sql, private readonly analytics: AnalyticsRepository) {}

  async configuration(): Promise<Settings> {
    const [row] = await this.sql`select settings from tv_wall_configuration where id=1`;
    return tvSettings.parse(row?.settings);
  }

  async configure(settings: Settings): Promise<Settings> {
    const [saved] = await this.sql`
      update tv_wall_configuration set settings=${JSON.stringify(settings)}::text::jsonb
      where id=1 and (select count(*) from sectors where deleted_at is null and id=any(${settings.sectorIds}::int[]))=${settings.sectorIds.length}
      returning settings`;
    if (!saved) throw new DomainError("TV_WALL_SECTOR_INVALID", "Seleção contém um setor inválido ou inativo.", 400);
    this.cache.clear();
    return tvSettings.parse(saved.settings);
  }

  async display(now = new Date(), selectedSectorIds?: number[]) {
    const config = await this.configuration();
    const { indicators, refreshSeconds, periodDays } = config;
    if (!indicators.length) return { refreshSeconds, periodDays, indicators: [] };
    const sectors = selectedSectorIds ?? config.sectorIds;
    if (!sectors.length || sectors.some(id => !config.sectorIds.includes(id)))
      throw new DomainError("TV_WALL_SECTOR_INVALID", "Seleção contém um setor não autorizado.", 400);
    const endDay = hospitalDay.format(now);
    const start = new Date(endDay + "T00:00:00Z");
    start.setUTCDate(start.getUTCDate() - periodDays);
    const from = start.toISOString().slice(0,10) + " 00:00 America/Sao_Paulo";
    const to = endDay + " 00:00 America/Sao_Paulo";
    const key = JSON.stringify([config, endDay, [...sectors].sort((a, b) => a - b)]);
    let entry = this.cache.get(key);
    if (!entry || entry.until <= now.getTime()) {
      const values = this.analytics.wallMetrics({ from, to }, sectors);
      entry = { until: now.getTime() + 30_000, values };
      this.cache.set(key, entry);
      if (this.cache.size > 64) this.cache.delete(this.cache.keys().next().value!);
      void values.catch(() => { if (this.cache.get(key)?.values === values) this.cache.delete(key); });
    }
    const values = entry.values;
    const parsed = wallValues.safeParse(await values);
    if (!parsed.success) {
      if (this.cache.get(key)?.values === values) this.cache.delete(key);
      throw new Error("Agregados inválidos da TV Wall.");
    }
    const metrics = parsed.data;
    return { refreshSeconds, periodDays, indicators: indicators.map(id => ({ id, value: metrics[id], status: metrics.availability[id] })) };
  }

  async subscribe(listener: () => void): Promise<() => void> {
    this.subscribers.add(listener);
    try {
      this.listener ??= this.sql.listen("fhdod_analytics_changed", () => {
        if (this.debounce) clearTimeout(this.debounce);
        this.debounce = setTimeout(() => {
          this.cache.clear();
          for (const subscriber of this.subscribers) subscriber();
        }, 3_000);
      });
      await this.listener;
    } catch (error) {
      this.subscribers.delete(listener);
      this.listener = undefined;
      throw error;
    }
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.subscribers.delete(listener);
      if (!this.subscribers.size) {
        if (this.debounce) clearTimeout(this.debounce);
        const listening = this.listener;
        this.listener = undefined;
        void listening?.then(handle => handle.unlisten()).catch(() => undefined);
      }
    };
  }
}
