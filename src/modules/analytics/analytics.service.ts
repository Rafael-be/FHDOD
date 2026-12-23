import type { AuthIdentity } from "../auth/auth.service.js";
import { DomainError } from "../../shared/core.js";
import type { AnalyticsFilter } from "./analytics.types.js";
import type { AnalyticsRepository } from "./analytics.repository.js";

export class AnalyticsService {
  private readonly minimumResponses: number;
  private readonly cache = new Map<string, { until: number; value: Promise<unknown> }>();
  private listening?: Promise<boolean>;
  constructor(private readonly repository: AnalyticsRepository, minimumResponses = Number(process.env.ANALYTICS_MIN_RESPONSES ?? 5)) {
    this.minimumResponses = Number.isSafeInteger(minimumResponses) && minimumResponses >= 1 && minimumResponses <= 1000 ? minimumResponses : 5;
  }
  private async authorizedSectors(actor: AuthIdentity, filter: AnalyticsFilter) {
    if (actor.role === "superuser") return null;
    if (actor.role !== "sector_manager") throw new DomainError("FORBIDDEN", "Acesso não permitido.", 403);
    const allowed = await this.repository.sectorIds(actor.userId);
    if ((filter.sectorIds ?? (filter.sectorId ? [filter.sectorId] : [])).some(id => !allowed.includes(id)))
      throw new DomainError("FORBIDDEN", "Setor fora do seu escopo.", 403);
    return allowed;
  }
  private async cached<T>(name: string, actor: AuthIdentity, filter: AnalyticsFilter, allowed: number[] | null,
    query: () => Promise<T>, fresh = false): Promise<T> {
    if (fresh) return query();
    if (typeof this.repository.onChanged !== "function") return query();
    this.listening ??= this.repository.onChanged(() => this.cache.clear()).then(() => true).catch(() => {
      this.listening = undefined;
      return false;
    });
    if (!await this.listening) return query();
    const key = JSON.stringify([name, actor.role, actor.userId, filter, allowed]);
    const existing = this.cache.get(key);
    if (existing && existing.until > Date.now()) return existing.value as Promise<T>;
    const value = query();
    this.cache.set(key, { until: Date.now() + 30 * 60_000, value });
    if (this.cache.size > 128) this.cache.delete(this.cache.keys().next().value!);
    void value.catch(() => { if (this.cache.get(key)?.value === value) this.cache.delete(key); });
    return value;
  }
  async dashboard(actor: AuthIdentity, filter: AnalyticsFilter, fresh = false) {
    const allowed = await this.authorizedSectors(actor, filter);
    return this.cached("dashboard", actor, filter, allowed, () => this.repository.dashboard(filter, allowed), fresh);
  }
  async overview(actor: AuthIdentity, filter: AnalyticsFilter) {
    const allowed = await this.authorizedSectors(actor, filter);
    const [consolidated, sectors] = await Promise.all([
      this.cached("dashboard", actor, filter, allowed, () => this.repository.dashboard(filter, allowed)),
      this.cached("heatmap", actor, filter, allowed, () => this.repository.heatmap(filter, allowed)),
    ]);
    return { consolidated, sectors };
  }
  async dropouts(actor: AuthIdentity, filter: AnalyticsFilter) {
    return this.repository.dropouts(filter, await this.authorizedSectors(actor, filter));
  }
  async globalQuestions(actor: AuthIdentity, filter: AnalyticsFilter, questionId?: number) {
    const allowed = await this.authorizedSectors(actor, filter);
    return this.cached(`globalQuestions:${questionId ?? "all"}`, actor, filter, allowed,
      () => this.repository.globalQuestions(filter, allowed, questionId));
  }
  async heatmap(actor: AuthIdentity, filter: AnalyticsFilter, fresh = false) {
    const allowed = await this.authorizedSectors(actor, filter);
    return this.cached("heatmap", actor, filter, allowed, () => this.repository.heatmap(filter, allowed), fresh);
  }
  async questionDistribution(actor: AuthIdentity, filter: AnalyticsFilter) {
    if (!filter.sectorId) throw new DomainError("VALIDATION_ERROR", "Informe sectorId.", 400);
    const allowed = await this.authorizedSectors(actor, filter);
    const result = await this.cached("questionDistribution", actor, filter, allowed,
      () => this.repository.questionDistribution(filter, allowed));
    if (!result) throw new DomainError("FORM_NOT_PUBLISHED", "Setor sem formulário publicado vigente.", 404);
    return result;
  }
  async criticalQuestions(actor: AuthIdentity, filter: AnalyticsFilter, limit: 3 | 5, fresh = false) {
    const allowed = await this.authorizedSectors(actor, filter);
    return { minimumResponses: this.minimumResponses,
      items: await this.cached(`criticalQuestions:${limit}:${this.minimumResponses}`, actor, filter, allowed,
        () => this.repository.criticalQuestions(filter, allowed, limit, this.minimumResponses), fresh) };
  }
}
