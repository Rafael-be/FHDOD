import postgres from "postgres";
import { FormDraftService } from "../../src/modules/submissions/form-draft.service.js";
import type { AuthIdentity } from "../../src/modules/auth/auth.service.js";
import { createFormFixture } from "../helpers/form-fixture.js";
import { publishEffectiveForm } from "../helpers/publish-form.js";
import { assertDisposableTestDatabase, testDatabaseUrl, usesIsolatedDatabase } from "../helpers/database.js";

const url = testDatabaseUrl();
const runtime = process.env.DATABASE_URL;
const integration = usesIsolatedDatabase(url, runtime) ? describe : describe.skip;

integration("form version favorites on disposable PostgreSQL", () => {
  it("enforces three favorites, idempotency, ordering and sector authorization", async () => {
    await assertDisposableTestDatabase(url!, runtime!);
    const fixture = await createFormFixture(url!, runtime!);
    const sql = postgres(url!, { max: 2 });
    const service = new FormDraftService(sql);
    const admin: AuthIdentity = { userId: fixture.adminId, sessionId: "favorites", role: "superuser", mustChangePassword: false };
    const manager: AuthIdentity = { userId: fixture.managerId, sessionId: "favorites-manager", role: "sector_manager", mustChangePassword: false };
    try {
      const versions = [await service.get(admin, fixture.sectorId)];
      for (let index = 0; index < 3; index += 1) versions.push({ publishedVersionId: await publishEffectiveForm(sql, fixture.sectorId, fixture.adminId) } as never);
      const ids = versions.map((version) => version.publishedVersionId!);
      await expect(service.favorite(manager, fixture.sectorId, ids[0]!)).resolves.toEqual({ favorite: true, versionId: ids[0] });
      await expect(service.favorite(manager, fixture.sectorId, ids[0]!)).resolves.toEqual({ favorite: true, versionId: ids[0] });
      await service.favorite(manager, fixture.sectorId, ids[1]!);
      await service.favorite(manager, fixture.sectorId, ids[2]!);
      await expect(service.favorite(manager, fixture.sectorId, ids[3]!)).rejects.toMatchObject({ code: "FORM_VERSION_FAVORITE_LIMIT" });
      const history = await service.history(manager, fixture.sectorId);
      expect(history.slice(0, 3).every((version) => version.favorite)).toBe(true);
      await expect(service.unfavorite(manager, fixture.sectorId, ids[1]!)).resolves.toEqual({ favorite: false, versionId: ids[1] });
      await expect(service.unfavorite(manager, fixture.sectorId, ids[1]!)).resolves.toEqual({ favorite: false, versionId: ids[1] });
      await expect(service.favorite(manager, fixture.otherSectorId, ids[0]!)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(service.favorite(admin, fixture.sectorId, 999999999)).rejects.toMatchObject({ code: "FORM_VERSION_NOT_FOUND" });
    } finally {
      await sql.end({ timeout: 5 });
      await fixture.cleanup();
    }
  });
});
