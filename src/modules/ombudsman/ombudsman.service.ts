import type { Clock } from "../../shared/core.js";
import type { AuthIdentity } from "../auth/auth.service.js";
import { DomainError } from "../../shared/core.js";
import { OmbudsmanRepository, type TicketFilters, type TicketInput, type TicketStatus } from "./ombudsman.repository.js";

export class OmbudsmanService {
  private readonly subscribers = new Set<(change: { type: "ombudsman.new" | "ombudsman.updated"; count: number }) => void>();
  private listener?: ReturnType<OmbudsmanRepository["onChanged"]>;
  private debounce?: ReturnType<typeof setTimeout>;
  private readonly pendingNew = new Set<string>();
  private readonly pendingUpdated = new Set<string>();
  constructor(private readonly repository: OmbudsmanRepository, private readonly clock: Clock) {}
  create(input:TicketInput) { return this.repository.create(input,this.clock.now()); }
  private authorize(actor:AuthIdentity) { if(actor.role!=="superuser") throw new DomainError("FORBIDDEN","Acesso à Ouvidoria não permitido.",403); }
  list(actor:AuthIdentity,filters:TicketFilters) { this.authorize(actor); return this.repository.list(filters); }
  async comments(actor:AuthIdentity,id:number,pagination:{page:number;pageSize:number}) { this.authorize(actor); if(!await this.repository.get(id)) throw new DomainError("TICKET_NOT_FOUND","Manifestação não encontrada.",404); return this.repository.comments(id,pagination.page,pagination.pageSize); }
  async addComment(actor:AuthIdentity,id:number,body:string) { this.authorize(actor); if(!await this.repository.get(id)) throw new DomainError("TICKET_NOT_FOUND","Manifestação não encontrada.",404); return this.repository.addComment(id,actor.userId,body); }
  async get(actor:AuthIdentity,id:number) { this.authorize(actor); const ticket=await this.repository.get(id); if(!ticket) throw new DomainError("TICKET_NOT_FOUND","Manifestação não encontrada.",404); return ticket; }
  updateStatus(actor:AuthIdentity,id:number,status:TicketStatus) { this.authorize(actor); return this.repository.updateStatus(id,status,actor.userId); }
  notifications(actor: AuthIdentity) { this.authorize(actor); return this.repository.notificationState(actor.userId); }
  markNotificationsSeen(actor: AuthIdentity) { this.authorize(actor); return this.repository.markNotificationsSeen(actor.userId); }
  setToastsEnabled(actor: AuthIdentity, enabled: boolean) { this.authorize(actor); return this.repository.setToastsEnabled(actor.userId, enabled); }
  async subscribe(actor: AuthIdentity, callback: (change: { type: "ombudsman.new" | "ombudsman.updated"; count: number }) => void) {
    this.authorize(actor);
    this.subscribers.add(callback);
    try {
      this.listener ??= this.repository.onChanged(value => {
        const [kind, id] = value.split(":");
        if (!id) return;
        if (kind === "new") this.pendingNew.add(id);
        else if (kind === "updated") this.pendingUpdated.add(id);
        if (this.debounce) clearTimeout(this.debounce);
        this.debounce = setTimeout(() => {
          const changes = [
            ...(this.pendingNew.size ? [{ type: "ombudsman.new" as const, count: this.pendingNew.size }] : []),
            ...(this.pendingUpdated.size ? [{ type: "ombudsman.updated" as const, count: this.pendingUpdated.size }] : []),
          ];
          this.pendingNew.clear(); this.pendingUpdated.clear();
          for (const subscriber of this.subscribers) for (const change of changes) subscriber(change);
        }, 3_000);
      });
      await this.listener;
    } catch (error) { this.subscribers.delete(callback); this.listener = undefined; throw error; }
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.subscribers.delete(callback);
      if (!this.subscribers.size) {
        if (this.debounce) clearTimeout(this.debounce);
        const listening = this.listener;
        this.listener = undefined;
        void listening?.then(handle => handle.unlisten()).catch(() => undefined);
      }
    };
  }
}
