import {registerHistory} from './historical-import.js';
import {registerPrepared} from './prepared-customers.js';
import {ensureOpen,registerLifecycle} from './import-lifecycle.js';
import {registerLegacySourceIntake,type LegacySourceIntake} from './legacy-source-intake.js';
import {trainingOwner,inventory} from './training-cycle.js';
import {canAttachSlip} from './deposit-control.js';
import {registerReportConsent} from "./whatsapp-reports.js";
import {worker,queueInbound,type Transport} from "./whatsapp-worker.js";
import {challenge,cloudApi} from './whatsapp-cloud.js';
import {registerPush,deliverPush,attachPushWorker,type BackgroundPush} from './communication-push.js';
import {government} from './public-relations.js';
import {provisionActivatedCompanyCashFund} from './group-cash-funds.js';
import {prepareGroupChart} from './item-accounting-mapping.js';
import {userEnrollment} from './user-enrollment.js';
import {securityRoleCompany} from './security-role-access.js';
import {assertEmployeeLoginHierarchy} from './personnel-structure.js';
import {syncEmployeeIdentity} from './personnel-directory.js';
import {auditHR} from './personnel-domain.js';
import {normalizeContactPayload} from './phone.js';
import {hrRight} from './personnel-domain.js';
import {registerMyWork} from './my-work.js';
import {investorProfileLock,investorRegistryDocumentRead} from './investor-registry.js';
import {registerPermissionAdmin} from './permission-admin.js';
import {jobPermissionCatalog,jobPermissionStore,syncAccountJobGrants} from './job-permissions.js';
import {registerSecurityRoles} from './security-roles.js';
import {investorEvidenceRead,investorEvidenceUpload,recordInvestorEvidence,registerInvestorEvidence} from './investor-evidence.js';
import {registerRecordLinks} from './record-links.js';
import {registerInvestorRatingPolicy} from './investor-rating.js';
import { projectOwnerSession,registerViewAs,viewAsCookie,isReadOnlyPost } from './view-as.js';
import { indexDocumentText } from './document-text.js';
import {registerCommunicationSetup,registerCommunication, receiveMeta} from './communication.js';
import { registerCommunications } from './communications.js';
import { registerCentralDashboard } from './central-dashboard.js';
import { registerCentralReports } from './central-reports.js';
import { registerInvestors } from './investors.js';
import {registerContractingCompanies} from './contracting-companies.js';
import { registerMarketing } from './marketing.js';
import {registerGroupAgents} from './group-agents.js';
import { registerApprovalCenter } from './approval-center.js';
import { registerDocumentCenter } from './document-center.js';
import { documentRight } from './document-access.js';
import { registerCollectionFollowup } from './collection-followup.js';
import {companyAuditView} from './company-audit.js';
import {withdrawAttachment} from './attachment-history.js';
import {registerTestWorkspace} from './test-workspace.js';
import {registerRegisters} from './registers.js';
import {registerResetControl,ResetWorker} from './reset-control.js';
import {registerTestUsers,assertTestAccess,registryKey} from './test-users.js';
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Pool, PoolClient } from "pg";
import { z } from "zod";
import {
  ApiError,
  requireOk,
  security,
  sha,
  transaction,
  AuthProvider,
  ObjectStore,
} from "./core.js";
import {
  model,
  audit,
  has,
  loadAreas,
  Areas,
  CompanyPolicy,
  UserPolicy,
  BankPolicy,
  persistBank,
  persistCompany,
  assertRevision,
  bounded,
} from "./data.js";
import {registerLedger} from './ledger.js';
import {registerPersonnel} from './personnel.js';
import {registerVehicles} from './vehicles.js';
import {registerRequestDrafts} from './request-drafts.js';
import {registerCustomers} from './customers.js';
import {L,ledgerRights} from './ledger-domain.js';
import {registerFinance,bankNotice,bankForDisplay,financeRight} from "./finance.js";
import {startReportSchedules} from './report-jobs.js';
import {internalReviewTick,scheduleOperations} from './communication-operations.js';
export interface Options {
  reportSchedules?:boolean;
  legacySourceIntake?:LegacySourceIntake;
  communicationTransport?:Transport & {push?:BackgroundPush};
  communicationSandbox?: { tenant: string; actor: string; numberId: string; secret: string; verifyToken?:string; push?:BackgroundPush; emulator?:ReturnType<typeof cloudApi> };
  pool: Pool;
  key: string;
  origin: string;
  secureCookies: boolean;
  auth: AuthProvider;
  objects: ObjectStore;
  importScanner?:Options["scan"];
  scan?: (
    file: Buffer,
    mime: string,
  ) => Promise<"clean" | "pending" | "rejected">;
  serveFrontend?: boolean;
  demoBankingMode?: boolean;
  testUsersEnabled?: boolean;
  resetEnabled?: boolean;
  resetWorker?: ResetWorker;
  resetStatus?: (id:string)=>Promise<any>;
}
export async function build(options: Options) {
  const { pool, auth, objects } = options,
    cipher = security(options.key),
    app = Fastify({
      logger: false,
      bodyLimit: 15 * 1024 * 1024,
      trustProxy: false,
    });
  await app.register(cookie);
  await app.register(rateLimit, { max: 300, timeWindow: "1 minute" });
  const sidName = options.secureCookies
    ? "__Host-ab_session"
    : "ab_local_session";
  app.addHook("onSend", async (req, reply, payload) => {
    reply
      .header(
        "Content-Security-Policy",
        req.url.startsWith("/api/documents/") && req.url.endsWith("/file")
          ? "sandbox; default-src 'none'"
          : "default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; frame-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      )
      .header("X-Content-Type-Options", "nosniff")
      .header("Referrer-Policy", "same-origin");
    if (req.url.startsWith("/api/")) reply.header("Cache-Control", "no-store");
    return payload;
  });
  app.addHook("onRequest", async (req) => {
    if (req.url.startsWith("/api/") && !["GET", "HEAD"].includes(req.method)) {
      requireOk(req.headers.origin === options.origin, 403, "invalidOrigin");
      requireOk(req.headers["x-ab-request"] === "1", 403, "csrfRequired");
    }
  });
  app.setErrorHandler((e: any, req, reply) => {
    let status = e.status || e.statusCode || 422,
      code = e.code || e.message;
    if (code === "duplicate") {
      status = 409;
    } else if (["denied", "ownerProtected"].includes(code)) {
      status = 403;
    } else if (e.code === "23505") {
      status = 409;
      code = "duplicate";
    } else if (e.code === "23503" || e.code === "23514" || e.code === "22P02") {
      status = 422;
      code = "invalidReference";
    } else if (e.code === "42501") {
      status = 403;
      code = "denied";
    } else if (
      !(e instanceof ApiError) &&
      ![
        "denied",
        "required",
        "invalid",
        "duplicate",
        "closedTerminal",
        "invalidIban",
        "invalidIbanFormat",
        "invalidIbanChecksum",
        "invalidSwift",
        "invalidDates",
        "invalidBalance",
        "invalidFields",
        "invalidMetadata",
        "invalidDate",
        "invalidSelection",
        "invalidEmirate",
        "cycle",
        "departmentCompany",
        "ownerProtected",
        "invalidId",
        "invalidReference",
      ].includes(code)
    ) {
      code = status >= 500 ? "unavailable" : "invalid";
    }
    if (status < 400 || status > 599) status = 422;
    const customerSaveRequest=['POST','PATCH'].includes(req.method)&&/^\/api\/customers(?:\/[0-9a-f-]+)?(?:\?|$)/i.test(req.url);const customerRequest=/^\/api\/(?:customers|customer-drafts)(?:[/?]|$)/.test(req.url);const validationIssues=e instanceof z.ZodError?e.issues.map(issue=>({code:issue.code,field:typeof issue.path[0]==='string'&&/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(issue.path[0])?issue.path[0]:undefined})):undefined;
    const invalidFields=e instanceof ApiError&&(e as any).fieldErrors?Object.keys((e as any).fieldErrors).filter(key=>/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key)):undefined;
    if(customerRequest)console.error(JSON.stringify({operation:/\/request-drafts\/[^/]+\/submit(?:\?|$)/.test(req.url)?'draft_submit':/\/request-drafts(?:\?|$)/.test(req.url)?'draft_save':undefined,errorType:e instanceof ApiError?'application':e instanceof z.ZodError?'schema':e instanceof TypeError?'type':'unexpected',validationIssues,invalidFields,event:customerSaveRequest?'customer_save_failed':'customer_request_failed',reference:req.id,stage:req.url.includes('/files')?'attachment':req.method==='GET'?'read':customerSaveRequest?'save':'validation',status,code:String(code).replace(/[^a-zA-Z0-9_]/g,'').slice(0,60),sqlState:typeof e.code==='string'&&/^[0-9A-Z]{5}$/.test(e.code)?e.code:undefined}));
    const enrollmentRequest=req.method==='POST'&&req.url.split('?')[0]==='/api/users';
    if(enrollmentRequest){const sqlState=typeof e.code==='string'&&/^[0-9A-Z]{5}$/.test(e.code)?e.code:undefined,providerCode=['email_exists','user_already_exists','email_address_invalid','email_address_not_authorized','weak_password','unexpected_failure'].includes(e.providerCode)?e.providerCode:undefined;console.error(JSON.stringify({event:'user_enrollment_failed',reference:req.id,stage:(req as any).enrollmentStage||'request',code:sqlState||String(code).replace(/[^a-zA-Z0-9_]/g,'').slice(0,60),providerCode,constraint:typeof e.constraint==='string'&&/^[a-z_0-9]{1,80}$/.test(e.constraint)?e.constraint:undefined}));if((req as any).enrollmentAuthCreated&&!(e instanceof ApiError)){code='enrollmentIncomplete';status=503;}}
    const ledgerActionRequest=req.method!=='GET'&&/^\/api\/ledger\//.test(req.url);if(ledgerActionRequest)console.error(JSON.stringify({event:'ledger_action_failed',reference:req.id,code:String(code).replace(/[^a-zA-Z0-9_]/g,'').slice(0,60),status}));const vehicleDecisionRequest=req.method==='POST'&&/^\/api\/vehicle-requests\/[0-9a-f-]+\/funding-decision(?:\?|$)/i.test(req.url);const collectionAttemptRequest=req.method==='POST'&&/^\/api\/collections\/tasks\/[0-9a-f-]+\/attempts(?:\?|$)/i.test(req.url);if(collectionAttemptRequest)console.error(JSON.stringify({event:'collection_attempt_failed',reference:req.id,code:String(code).replace(/[^a-zA-Z0-9_]/g,'').slice(0,60),status}));if(vehicleDecisionRequest)console.error(JSON.stringify({event:'vehicle_decision_failed',reference:req.id,code:String(code).replace(/[^a-zA-Z0-9_]/g,'').slice(0,60),status}));reply.code(status).send({ error: code, ...(e instanceof ApiError&&code==='departmentInUse'?{links:(e as any).links}:{}), ...(customerRequest||enrollmentRequest||vehicleDecisionRequest||collectionAttemptRequest||ledgerActionRequest?{reference:req.id}:{}), ...(e instanceof ApiError&&code==='itemAccountingMappingPending'&&(e as any).missingAccounts?{missingAccounts:(e as any).missingAccounts,companyId:(e as any).companyId}:{}), ...(e instanceof ApiError && code==='investorExists' && (e as any).existingInvestorId ? {existingInvestorId:(e as any).existingInvestorId}: {}), ...(e instanceof ApiError && (e as any).fieldErrors ? {fieldErrors:(e as any).fieldErrors}: {}) });
  });
  const uuid = (v: any) => z.uuid().parse(v);
  const session = async (req: any,realOnly=false) => {
    const sid = req.cookies[sidName];
    requireOk(
      typeof sid === "string" && /^[A-Za-z0-9_-]{43}$/.test(sid),
      401,
      "loginRequired",
    );
    if((await pool.query("select to_regprocedure('ab.hr_enforce_session(text)') ok")).rows[0].ok)await pool.query("select ab.hr_enforce_session($1)",[sha(sid)]);
    const r = await pool.query("select * from ab.read_session($1)", [sha(sid)]);
    requireOk(r.rowCount === 1, 401, "loginRequired");
    const s = r.rows[0];
    let identity;
    try {
      identity = await auth.verify(cipher.open(s.token_cipher).token);
    } catch (err) {
      // Fail closed without labelling an identity-provider outage as a lost session.
      if ((err instanceof ApiError && err.status >= 500) ||
          err instanceof TypeError || (err instanceof Error && err.name === "TimeoutError"))
        throw new ApiError(503, "providerUnavailable");
      throw new ApiError(401, "loginRequired");
    }
    const p = await pool.query("select * from ab.principal($1)", [
      uuid(identity),
    ]);
    requireOk(
      p.rows[0]?.id === s.user_id && p.rows[0]?.tenant_id === s.tenant_id,
      401,
      "loginRequired",
    );
    await transaction(pool,s.tenant_id,s.user_id,c=>assertTestAccess(c,s.user_id,options.testUsersEnabled===true));
    if (!["GET", "HEAD"].includes(req.method)) {
      const expected = cipher.digest("csrf:" + sid),
        actual = String(req.headers["x-csrf-token"] || "");
      requireOk(
        actual.length === expected.length &&
          timingSafeEqual(Buffer.from(actual), Buffer.from(expected)),
        403,
        "csrfRequired",
      );
    }
    const real={...s,sid};return realOnly?real:projectOwnerSession(pool,cipher,real,req,options.testUsersEnabled===true);
  };
  registerViewAs(app,{pool,cipher,session,secureCookies:options.secureCookies,testEnabled:options.testUsersEnabled===true});
  registerTestUsers(app,{pool,key:options.key,auth,enabled:options.testUsersEnabled===true,session});
  registerTestWorkspace(app,{pool,auth,enabled:options.testUsersEnabled===true,session});
  registerResetControl(app,{pool,key:options.key,auth,enabled:options.resetEnabled===true,worker:options.resetWorker,session,status:options.resetStatus});
  const call =
    (handler: (c: PoolClient, m: any, s: any, req: any) => Promise<any>) =>
    async (req: any) => {
      const s = await session(req);
      const dashboardProjection=req.query?.asUserId!==undefined;
      requireOk(!dashboardProjection||['GET','HEAD'].includes(req.method),403,'dashboardPreviewReadOnly');
      if(req.body)req.body=normalizeContactPayload(req.body);
      return transaction(pool, s.tenant_id, s.user_id, async (c) => {
        // Personnel exports are never cached. Manual invoice replays recheck scope and read the invoice itself.
        const importPath=req.routeOptions.url||req.url;
        const importEndpoint=/^\/api\/(?:legacy-source-intake|data-imports|customer-imports|vehicle-imports|ledger\/(?:invoice-imports|accounting-imports))(?:\/|\?|$)/.test(importPath);
        if(importEndpoint){
          const requester=(await c.query('select role_id,status from ab.users where tenant_id=$1 and id=$2',[s.tenant_id,s.user_id])).rows[0];
          requireOk(requester?.role_id==='owner'&&requester.status==='Active'&&!s.viewAs&&!dashboardProjection,403,'ownerOnly');
          if(req.method==='POST'&&!importPath.endsWith('/lifecycle')){
            const segment=importPath.split('/')[2];
            const kinds:Record<string,string>={'customer-imports':'customers','vehicle-imports':'vehicles'};
            const kind=segment==='ledger'?(importPath.includes('/invoice-imports')?'invoice':
              importPath.endsWith('/commit')?null:(req.body as any)?.type):
              kinds[segment]||(req.params as any).kind||importPath.split('/')[3];
            if(kind)await ensureOpen(c,s,kind);
          }
        }
        const key = req.url.startsWith('/api/legacy-source-intake/') || /^\/api\/communication\/[a-f0-9-]+\/(translate|agent-preview)$/.test(req.url.split("?")[0]) || s.viewAs || dashboardProjection || req.method === "GET" || req.url.split("?")[0] === "/api/ledger/invoices/manual" || isReadOnlyPost(req.url.split("?")[0]) ? undefined : req.headers["idempotency-key"];
        const fingerprint = cipher.digest(
          req.method + req.url + JSON.stringify(req.body || null),
        );
        if (key) {
          uuid(key);
          // A retry can overlap a still-running customer creation after response loss.
          // Serialize its existing receipt before reading the cache, without changing other domains.
          if (['POST','PATCH'].includes(req.method) && (/^\/api\/(?:finance|ledger|bank-accounts)(?:\/|$)/.test(req.url)||req.url.startsWith('/api/communication/')||/^\/api\/ledger\/(?:collections|custody|deposits)(?:\/|\?|$)/i.test(req.url)||/^\/api\/customers(?:\/[0-9a-f-]+)?(?:\?|$)/i.test(req.url)||/^\/api\/customers\/[0-9a-f-]+\/request-drafts(?:\/[0-9a-f-]+\/submit)?(?:\?|$)/i.test(req.url)))
            await c.query('select pg_advisory_xact_lock(hashtext($1))',['customer-save-receipt:'+s.user_id+':'+key]);
          const cached = (
            await c.query(
              "select fingerprint,response from ab.request_dedup where actor_id=$1 and key=$2",
              [s.user_id, key],
            )
          ).rows[0];
          if (cached) {
            requireOk(
              cached.fingerprint === fingerprint,
              409,
              "idempotencyConflict",
            );
            return cached.response;
          }
        }
        const result = await handler(
          c,
          await model(c, s.user_id, cipher),
          s,
          req,
        );
        if (key)
          await c.query("insert into ab.request_dedup values($1,$2,$3,$4,$5)", [
            s.tenant_id,
            s.user_id,
            key,
            fingerprint,
            JSON.stringify(result),
          ]);
        return result;
      },s.viewAs||dashboardProjection?{readOnly:true,auditActor:s.viewAs?.ownerId||s.user_id}:undefined);
    };
  app.get('/api/training-reset',call(async(c,m,s,req)=>{
    requireOk(trainingOwner(m.actor,s)&&req.query?.asUserId===undefined,403,'denied');
    const last=(await c.query("select value from ab.settings where tenant_id=$1 and key='training-cycle-v1'",[s.tenant_id])).rows[0]?.value;
    return {...await inventory(c,cipher),last};
  }));
  registerPermissionAdmin(app,call,cipher);registerSecurityRoles(app,call,cipher);
  registerFinance(app,call,cipher);
  (options as any).requestCreators={};
  registerLegacySourceIntake(app,call,options.legacySourceIntake);
  registerLifecycle(app,call,options.legacySourceIntake);
  registerPrepared(app,call,options.legacySourceIntake,cipher,options.importScanner??options.scan);
  registerHistory(app,call,options.legacySourceIntake,cipher,options.importScanner??options.scan);
  registerCustomers(app,call,cipher,options);
  registerCollectionFollowup(app,call,cipher);
  registerDocumentCenter(app,call,cipher,options);
  registerApprovalCenter(app,call,cipher);
 registerMyWork(app,call,cipher);
  registerRecordLinks(app,call,cipher);
  registerInvestorEvidence(app,call);
  const marketing=registerMarketing(app,call,cipher);
  registerGroupAgents(app,call,cipher,marketing);
  registerContractingCompanies(app,call,cipher);
  registerInvestors(app,call,cipher);
  registerInvestorRatingPolicy(app,call,cipher);
  registerCentralReports(app,call,cipher);
  registerCentralDashboard(app,call,cipher);
  registerCommunications(app,call,cipher,options);
  const live=options.communicationTransport;
  requireOk(!live||!options.communicationSandbox,500,'ambiguousTransport')
  const sandbox = options.communicationSandbox||live;
  if(options.reportSchedules){
    const stop=startReportSchedules(pool,options.key,()=>internalReviewTick(pool,cipher),live?()=>transaction(pool,live.tenant,live.actor,
      c=>scheduleOperations(c,cipher,live.tenant,live.numberId)):undefined);
    app.addHook("onClose",stop);
  }
  registerCommunicationSetup(app,call,cipher,sandbox?.tenant,!!live);
  const webhookPath=live?"/webhooks/whatsapp":"/sandbox/whatsapp";
  if(live){
    const queue=worker(pool,cipher,live)
    let busy=false
    const interval=setInterval(async()=>{
      if(busy)return
      busy=true
      try{
        try{await queue.sweep()}catch{app.log.warn("Communication maintenance deferred")}
        for(let i=0;i<10&&await queue.tick();i++){}
      }
      catch{app.log.warn("Communication worker deferred")}
      finally{busy=false}
    },5000)
    interval.unref()
    app.addHook("onClose",async()=>{clearInterval(interval)})
  }
  if (sandbox) {
    registerReportConsent(app,call,cipher,sandbox.tenant);
    registerCommunication(app, call, cipher,options.communicationSandbox?.emulator,live?.tenant);
    const push=sandbox.push;
    registerPush(app,call,cipher,push?.vapid.publicKey);
    if(push)attachPushWorker(app,()=>transaction(pool,sandbox.tenant,sandbox.actor,
      c=>deliverPush(c,cipher,push.vapid,push.send)));
    app.get(webhookPath,async req=>challenge(req.query,sandbox.verifyToken||""));
    // Encapsulate raw parsing so authenticated JSON routes keep their parser and CSRF checks.
    await app.register(async (hooks) => {
      hooks.removeContentTypeParser("application/json");
      hooks.addContentTypeParser("application/json", { parseAs: "buffer", bodyLimit: 1048576 },
        (_req, bytes, done) => done(null, bytes));
      hooks.post(webhookPath, async (req) => {
        requireOk(Buffer.isBuffer(req.body), 415, "invalidEvent");
        const raw = req.body;
        const signature = String(req.headers["x-hub-signature-256"] || "");
        await transaction(pool, sandbox.tenant, sandbox.actor, (c) =>
          live?queueInbound(c,cipher,live,raw,signature):receiveMeta(c, cipher, raw, signature, sandbox.secret, sandbox.numberId,sandbox.actor,options.communicationSandbox?.emulator?.download));
        return { received: true };
      });
    });
  }

  const {postCashDraft}=registerVehicles(app,call,cipher,options);
  registerRequestDrafts(app,call,cipher,(options as any).requestCreators);
  registerRegisters(app,call,cipher);
  registerLedger(app,call,cipher,{objects,postCashDraft});
  registerPersonnel(app,call,cipher,options);
  app.get("/api/health", async () => {
    await pool.query("select 1");
    return {
      mode: "central",
      database: "reachable",
      provider: "configured-not-probed",
    };
  });
  app.post(
    "/api/login",
    { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const data = z
        .object({
          username: z.string().trim().min(3).max(64),
          password: z.string().min(1).max(128),
        })
        .parse(req.body);
      try {
        const r = await pool.query("select ab.login_identity($1) email", [
          data.username,
        ]);
        const email = r.rows[0]?.email; // Nonexistent names still exercise the provider path.
        const user = await auth.login(
          email || "nonexistent-test-account@invalid.invalid",
          data.password,
        );
        requireOk(email, 401, "loginFailed");
        const actual = await auth.verify(user.token);
        requireOk(actual === user.id, 401, "loginFailed");
        if((await pool.query("select to_regprocedure('ab.hr_enforce_auth(uuid)') ok")).rows[0].ok)await pool.query("select ab.hr_enforce_auth($1)",[uuid(user.id)]);
        const p = (
          await pool.query("select * from ab.principal($1)", [uuid(user.id)])
        ).rows[0];
        requireOk(p, 401, "loginFailed");
        const sid = randomBytes(32).toString("base64url");
        await transaction(pool, p.tenant_id, p.id, async (c) => {
          await assertTestAccess(c,p.id,options.testUsersEnabled===true);
          await c.query("insert into ab.sessions values($1,$2,$3,$4,$5)", [
            sha(sid),
            p.tenant_id,
            p.id,
            cipher.seal({ token: user.token }),
            new Date(Date.now() + Math.min(user.expiresIn, 3600) * 1000),
          ]);
          await audit(c, p.tenant_id, p.id, "login", "session", null);
        });
        reply.setCookie(sidName, sid, {
          httpOnly: true,
          secure: options.secureCookies,
          sameSite: "strict",
          path: "/",
          maxAge: Math.min(user.expiresIn, 3600),
        });
        reply.clearCookie(viewAsCookie,{path:"/"});
        return { ok: true };
      } catch {
        throw new ApiError(401, "loginFailed");
      }
    },
  );
  app.post("/api/logout", async (req, reply) => {
    const s = await session(req);
    await transaction(pool, s.tenant_id, s.user_id, async (c) => {
      await c.query(
        "update ab.sessions set expires_at=now() where id_hash=$1",
        [sha(s.sid)],
      );
      await audit(c, s.tenant_id, s.user_id, "logout", "session", null);
    });
    try {
      await auth.logout(cipher.open(s.token_cipher).token);
    } catch {}
    reply.clearCookie(sidName, { path: "/" });
    reply.clearCookie(viewAsCookie,{path:"/"});
    return { ok: true };
  });
  app.get(
    "/api/bootstrap",
    call(async (c, m, s) => {
      const areas = await loadAreas(c);
      const visibleUsers = m.policy.list(s.user_id);
      const linkedEmployees=(await c.query("select to_regclass('ab.hr_employees') ok")).rows[0].ok?(await c.query('select id,user_id,company_id,department_id,payload_cipher from ab.hr_employees where user_id is not null')).rows:[];
      const users = [];
      for (const u of visibleUsers) {
        if (!(u.id === s.user_id || m.policy.can(s.user_id, "edit", u))) {
          delete u.emiratesId;
          delete u.nationality;
        }
        if (u.id === s.user_id || m.policy.can(s.user_id, "edit", u)) {
          const p = await c.query(
            "select private_cipher from ab.users where id=$1",
            [u.id],
          );
          if (p.rows[0].private_cipher)
            Object.assign(u, cipher.open(p.rows[0].private_cipher));
        }
        const staff=linkedEmployees.find((e:any)=>e.user_id===u.id);if(staff&&(m.actor.roleId==='owner'||u.id===s.user_id||hrRight(m,'view',staff.company_id)))u.employeeId=staff.id;
        // Directory filtering only. Never change the memberships evaluated by policy.
        if(staff && m.actor.roleId==='owner'){
          const extra=cipher.open(staff.payload_cipher).additionalDepartmentIds||[];
          u.staffUnitIds=[...new Set([staff.department_id,...extra].filter(Boolean))];
        }
        users.push(u);
      }
      // Other modules need company selectors, not unrestricted company profiles.
      const referenceIds = new Set(m.actor.companyIds);
      for (const g of m.grants) {
        if (g.user_id===s.user_id && g.scope_type==='company') referenceIds.add(g.company_id);
      }
      const companies = m.state.companies.flatMap((co:any)=>{
        if(!securityRoleCompany(m,co.id))return [];
        if(m.company.canRead(co.id))return [co];
        const bankCreate=m.bank.can("create",co.id);
        if(!referenceIds.has(co.id)&&!bankCreate&&!m.bank.can("view",co.id))return [];
        return [{
          id:co.id, englishName:co.englishName, arabicName:co.arabicName,
          licenseId:co.licenseId, ...(bankCreate?{status:co.status}:{})
        }];
      });
      const ownAudit = (
        await c.query(
          "select * from ab.audit_events where ($1::boolean or actor_id=$2) order by created_at desc limit 500",
          [m.actor.roleId === "owner", s.user_id],
        )
      ).rows.map((raw) => {const r=companyAuditView(cipher,raw,m.company.canRead(raw.entity_id)&&securityRoleCompany(m,raw.entity_id));return ({
        entityType:r.entity_type,companyChange:r.companyChange,
        id: r.id,
        at: r.created_at.toISOString(),
        actorId: r.actor_id,
        targetId: r.entity_id,
        action: r.action,
        fields: r.fields,
      });});
      const bankRows = m.bank.list();
      const bankAccountAudit = (
        await c.query(
          "select * from ab.audit_events where entity_type='bank' and entity_id=any($1::text[]) order by created_at",
          [bankRows.map((r: any) => r.id)],
        )
      ).rows.map((r) => ({
        id: r.id,
        at: r.created_at.toISOString(),
        actorId: r.actor_id,
        accountId: r.entity_id,
        action: r.action,
        fields: r.fields,
      }));
      const grants = m.initialGrants.filter((g: any) =>
        visibleUsers.some((u: any) => u.id === g.userId),
      );
      const settings = (await c.query("select key,value from ab.settings"))
        .rows;
      return {
        actor: {...m.actor,canEnterLedger:m.state.companies.some((co:any)=>L.canEnter(ledgerRights(m,co.id))),canViewPersonnel:m.state.companies.some((co:any)=>hrRight(m,'view',co.id))},
        viewAs:s.viewAs||null,
        trainingResetAvailable:trainingOwner(m.actor,s),
        resetTestDatabaseAvailable: options.resetEnabled===true&&m.actor.roleId==='owner'&&m.actor.username==='trial_4db27b82b8bf',
        testUsersAvailable: options.testUsersEnabled===true&&m.actor.roleId==='owner',
        audit: ownAudit,
        summary: m.policy.summary(),
        bankAccountAudit,
        sessionExpiresAt:s.expires_at,
        csrfToken: cipher.digest("csrf:" + s.sid),
        users,
        roles: m.state.roles,
        companies,
        departments: m.state.departments,
        bankAccounts: bankRows.map((b:any)=>bankForDisplay(m,b)),
        bankReference: m.state.bankReference,
        bankAccountPurposes: m.state.bankAccountPurposes,
        areas,
        grants,
        companyDocumentAlertDays: settings.find(
          (r) => r.key === "companyDocumentAlertDays",
        )?.value || [60, 30, 7],
      };
    }),
  );
  app.post(
    "/api/departments",
    call(async (c, m, s, req) => {
      requireOk(m.actor.roleId === "owner");
      const d = z
        .object({
          companyId: z.uuid(),
          name: z.string().trim().min(1).max(160),
          managerId: z.uuid().optional(),
        })
        .strict()
        .parse(req.body);
      requireOk(
        m.state.companies.some((co: any) => co.id === d.companyId),
        422,
        "invalidReference",
      );
      if (d.managerId)
        requireOk(
          m.state.users.some(
            (u: any) =>
              u.id === d.managerId && u.companyIds.includes(d.companyId),
          ),
          422,
          "invalidReference",
        );
      await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':department:'+d.companyId]);
      requireOk(!government(d),422,"invalidDepartmentType");
      requireOk(!(await c.query(`select 1 from ab.departments d left join ab.settings s on s.tenant_id=d.tenant_id and s.key='department-profile:'||d.id::text where d.company_id=$1 and (lower(trim(d.name))=lower(trim($2)) or lower(trim(s.value->>'nameAr'))=lower(trim($2)) or lower(trim(s.value->>'nameEn'))=lower(trim($2)))`,[d.companyId,d.name])).rowCount,409,'duplicateDepartment');
      const id = randomUUID();
      await c.query(
        "insert into ab.departments(id,tenant_id,company_id,name,manager_id)values($1,$2,$3,$4,$5)",
        [id, s.tenant_id, d.companyId, d.name, d.managerId || null],
      );
      await audit(c, s.tenant_id, s.user_id, "created", "department", id, [
        "name",
        "companyId",
        "managerId",
      ]);
      return { id };
    }),
  );
  app.post(
    "/api/companies",
    call(async (c, m, s, req) => {
      const id=await persistCompany(c,m,s.tenant_id,req.body);
      const accounts=await prepareGroupChart(c,s.tenant_id,id,s.user_id);
      if(accounts.length)await audit(c,s.tenant_id,s.user_id,'shared_item_accounts_configured','company',id,accounts.map((row:any)=>row.id));
      if(m.state.companies.find((co:any)=>co.id===id)?.status==='Active')await provisionActivatedCompanyCashFund(c,cipher,s,id);
      const inScope=securityRoleCompany(m,id);
      return {id,canRead:inScope&&!!m.company.canRead(id),canManageFiles:inScope&&!!m.company.canManageFiles(id)};
    }),
  );
  app.patch(
    "/api/companies/:id",
    call(async (c, m, s, req) => {
      const id=uuid(req.params.id);
      const before=m.state.companies.find((co:any)=>co.id===id)?.status;
      await persistCompany(c,m,s.tenant_id,req.body,id);
      if(before!=='Active'&&m.state.companies.find((co:any)=>co.id===id)?.status==='Active'){
        await prepareGroupChart(c,s.tenant_id,id,s.user_id);
        await provisionActivatedCompanyCashFund(c,cipher,s,id);
      }
      return {id};
    }),
  );
  app.get(
    "/api/companies/:id",
    call(async (c, m, s, req) => {const companyId=uuid(req.params.id);requireOk(securityRoleCompany(m,companyId)&&m.company.canRead(companyId),403,'companyScopeDenied');return m.company.get(companyId);}),
  );
  const saveBank=async(c:any,m:any,s:any,req:any,bankId?:string)=>{
    const prior=bankId?m.bank.get(bankId):null;
    if(!financeRight(m,'finance_sensitive',prior?.companyId||req.body?.companyId)){
      if(prior)requireOk(req.body?.openingBalance===undefined,403,'denied');
      else requireOk(/^0(?:\.0{1,3})?$/.test(String(req.body?.openingBalance)),403,'denied');
    }
    const saved=await persistBank(c,m,cipher,s.tenant_id,req.body,bankId);
    const row=(await c.query('select company_id,status,revision from ab.bank_accounts where id=$1',[saved])).rows[0];
    const action=!prior?'created':prior.status!==row.status?(row.status==='Closed'?'closed':'status'):'updated';
    if(!prior||prior.revision!==row.revision)await bankNotice(c,m,s,saved,row.company_id,action,row.revision,prior,cipher.open((await c.query('select payload_cipher from ab.bank_accounts where id=$1',[saved])).rows[0].payload_cipher),cipher);
    return {id:saved,canRead:m.bank.can('view',row.company_id)};
  };
  app.post('/api/bank-accounts',call((c,m,s,req)=>saveBank(c,m,s,req)));
  app.patch('/api/bank-accounts/:id',call((c,m,s,req)=>saveBank(c,m,s,req,uuid(req.params.id))));
  app.get(
    "/api/bank-accounts/:id",
    call(async (c, m, s, req) => bankForDisplay(m,m.bank.get(uuid(req.params.id)))),
  );
  app.post(
    "/api/references/:kind",
    call(async (c, m, s, req) => {
      requireOk(["bank", "purpose"].includes(req.params.kind), 422, "invalid");
      const row = m.bank.addReference(req.params.kind, bounded(req.body));
      await c.query(
        "insert into ab.bank_references values($1,$2,$3,$4) on conflict do nothing",
        [s.tenant_id, row.id, req.params.kind, row],
      );
      await audit(c, s.tenant_id, s.user_id, "created", "reference", row.id);
      return row;
    }),
  );
  app.post(
    "/api/areas",
    call(async (c, m, s, req) => {
      requireOk(
        has(m.actor, "create_company") ||
          has(m.actor, "edit_company") ||
          has(m.actor, "manage_area_reference"),
      );
      const data = z
        .object({
          emirateId: z.string(),
          ar: z.string().max(160),
          en: z.string().max(160),
        })
        .parse(req.body);
      requireOk(data.ar.trim() || data.en.trim(), 422, "required");
      requireOk(
        Areas.emirates.some((e: any) => e.id === data.emirateId),
        422,
        "invalidEmirate",
      );
      const names = [data.ar, data.en].map(Areas.normalize).filter(Boolean);
      const existing = await c.query(
        "select area_id from ab.area_aliases where emirate_id=$1 and normalized_name=any($2)",
        [data.emirateId, names],
      );
      const ids = [...new Set(existing.rows.map((r) => r.area_id))];
      requireOk(ids.length <= 1, 409, "ambiguousArea");
      if (ids[0]) return { id: ids[0], existing: true };
      const id = randomUUID(),
        row = {
          ar: data.ar.trim(),
          en: data.en.trim(),
          aliases: [],
          sourceId: "central-user",
        };
      await c.query(
        "insert into ab.areas(tenant_id,id,emirate_id,data,created_by)values($1,$2,$3,$4,$5)",
        [s.tenant_id, id, data.emirateId, row, s.user_id],
      );
      for (const name of new Set(names))
        await c.query("insert into ab.area_aliases values($1,$2,$3,$4)", [
          s.tenant_id,
          data.emirateId,
          name,
          id,
        ]);
      await audit(c, s.tenant_id, s.user_id, "created", "area", id);
      return { id };
    }),
  );
  app.patch(
    "/api/settings/alerts",
    call(async (c, m, s, req) => {
      requireOk(m.company.canConfigure());
      const days = CompanyPolicy.alertDays((req.body as any).days);
      await c.query(
        "insert into ab.settings values($1,'companyDocumentAlertDays',$2) on conflict(tenant_id,key)do update set value=excluded.value",
        [s.tenant_id, JSON.stringify(days)],
      );
      await audit(
        c,
        s.tenant_id,
        s.user_id,
        "updated",
        "settings",
        "companyDocumentAlertDays",
        ["days"],
      );
      return { ok: true };
    }),
  );
  // User creation uses the shared scope/owner/escalation checks before any provider enrollment.
  const enrollment=userEnrollment(pool,auth,cipher);
  app.addHook('onClose',async()=>enrollment.close());
  const userSave = async (c: PoolClient, m: any, s: any, req: any) => {
    req.enrollmentStage='validation';
    let input = bounded(req.body);
    const id = req.params.id ? uuid(req.params.id) : undefined;
    let employeeSource:any=null;
    if(!id&&input.sourceEmployeeId){requireOk(m.actor.roleId==='owner',403,'ownerOnly');if(input.confirmEmployeeLink!==true)throw Object.assign(new ApiError(422,'employeeLinkConfirmationRequired'),{fieldErrors:{confirmEmployeeLink:'employeeLinkConfirmationRequired'}});employeeSource=(await c.query('select * from ab.hr_employees where id=$1 for update',[uuid(input.sourceEmployeeId)])).rows[0];requireOk(employeeSource,404,'notFound');requireOk(!employeeSource.user_id,409,'loginAlreadyLinked');requireOk(!['Ended','Inactive'].includes(employeeSource.state),409,'employmentInactive');const source=cipher.open(employeeSource.payload_cipher);input={...input,nameAr:source.nameAr,nameEn:source.nameEn,phone:source.phone||'',email:source.email||input.email||'',jobTitle:employeeSource.job_title,hireDate:employeeSource.hired_on.toISOString().slice(0,10)};requireOk(input.companyIds?.includes(employeeSource.company_id),422,'invalidUserCompany');}
    delete input.sourceEmployeeId;delete input.confirmEmployeeLink;
    let previous: any;
    if (id) {
      previous = m.policy.actor(id);
      requireOk(previous, 404, "notFound");
      assertRevision(previous.revision, input.revision);
      if((await c.query("select to_regclass('ab.hr_employees') ok")).rows[0].ok&&(await c.query('select 1 from ab.hr_employees where user_id=$1',[id])).rowCount){for(const key of ['nameAr','nameEn','emiratesId','nationality','phone','jobTitle','hireDate'])if(Object.hasOwn(input,key))requireOk(String(input[key]||'')===String(previous[key]||''),409,'employeeProfileRequired');}
      input = { ...previous, ...input };
      const privateRow = (
        await c.query("select private_cipher from ab.users where id=$1", [id])
      ).rows[0];
      if (privateRow?.private_cipher) {
        const privateData = cipher.open(privateRow.private_cipher);
        for (const k of ["emiratesId", "nationality"])
          if (!Object.hasOwn(input, k)) input[k] = privateData[k] || "";
      }
    }
    if(!id){const fields=UserPolicy.fieldErrors(input,{passwordRequired:true});if(Object.keys(fields).length)throw Object.assign(new ApiError(422,fields.password?'weak':'invalid'),{fieldErrors:fields});}
    const saved = m.policy.update(s.user_id, id || null, input, [], {
      roleId: input.baseRole || "employee",
    });
    const newDepartments=saved.departmentIds.filter((key:string)=>!previous?.departmentIds?.includes(key));
    if(newDepartments.length){
      await c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[s.tenant_id+':department-directory']);
      const inactive=await c.query(`select 1 from ab.settings where tenant_id=$1
        and key=any($2::text[]) and value->>'status'='Inactive'`,
        [s.tenant_id,newDepartments.map((key:string)=>'department-profile:'+key)]);
      requireOk(!inactive.rowCount,422,'invalidDepartment');
    }
    let authId: string | undefined,ticket:any;
    if(!id){requireOk(!(await c.query('select 1 from ab.users where lower(username)=lower($1)or lower(auth_email)=lower($2)',[saved.username,saved.email])).rowCount,409,'duplicate');ticket=await enrollment.reserve(s,input,saved,employeeSource?.id);if(employeeSource)await assertEmployeeLoginHierarchy(c,cipher,employeeSource.id,ticket.record.userId);}
    if (!id) {
      const password = z.string().min(12).max(128).parse(input.password);
      requireOk(
        /[A-Z]/.test(password) &&
          /[a-z]/.test(password) &&
          /\d/.test(password) &&
          /[^a-zA-Z0-9\s]/.test(password) &&
          !/\s/.test(password),
        422,
        "weak",
      );
      req.enrollmentStage='authentication';
      authId = await enrollment.authenticate(s,ticket,password);
      req.enrollmentAuthCreated=true;
      uuid(authId);
    }
    const realId = id || ticket.record.userId;
    const {
      emiratesId,
      nationality,
      id: drop,
      roleId,
      status,
      username,
      managerId,
      companyIds,
      departmentIds,
      companyId,
      departmentId,
      revision,
      ...payload
    } = saved;
    if(!id)delete payload.ownerCreatedTest;
    if(!id&&options.testUsersEnabled&&m.actor.roleId==="owner")payload.ownerCreatedTest={owner:s.user_id};
    if(id){if(previous?.ownerCreatedTest)payload.ownerCreatedTest=previous.ownerCreatedTest;else delete payload.ownerCreatedTest;}
    req.enrollmentStage='persistence';
    if (!id)
      await c.query(
        "insert into ab.users(id,tenant_id,auth_id,auth_email,username,role_id,status,manager_id,data,private_cipher)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
        [
          realId,
          s.tenant_id,
          authId,
          saved.email,
          username,
          roleId,
          status,
          managerId || null,
          payload,
          cipher.seal({
            emiratesId: emiratesId || "",
            nationality: nationality || "",
          }),
        ],
      );
    else
      await c.query(
        "update ab.users set username=$2,status=$3,manager_id=$4,data=$5,private_cipher=$6,revision=revision+1,updated_at=now() where id=$1",
        [
          realId,
          username,
          status,
          managerId || null,
          payload,
          cipher.seal({
            emiratesId: emiratesId || "",
            nationality: nationality || "",
          }),
        ],
      );
    // Preserve membership history: UPDATE/INSERT only; inactive rows are retained by a later migration.
    await c.query("select ab.replace_memberships($1,$2,$3,$4)", [
      realId,
      s.tenant_id,
      companyIds,
      departmentIds,
    ]);
    if(id){
      const previousCompanies=new Set(previous.companyIds);
      const addedCompanies=m.state.companies
        .filter((company:any)=>company.status==='Active'&&companyIds.includes(company.id)&&!previousCompanies.has(company.id))
        .map((company:any)=>company.id);
      if(addedCompanies.length||(previous.companyIds||[]).some((companyId:string)=>!companyIds.includes(companyId)))
        await syncAccountJobGrants(c,s,realId,companyIds,addedCompanies);
    }
    if(employeeSource){req.enrollmentStage='employee-link';await assertEmployeeLoginHierarchy(c,cipher,employeeSource.id,realId);await c.query('update ab.hr_employees set user_id=$2,revision=revision+1 where id=$1',[employeeSource.id,realId]);await syncEmployeeIdentity(c,cipher,realId,cipher.open(employeeSource.payload_cipher));await auditHR(c,cipher,s,employeeSource,'employee_login_linked',null,{userId:realId,confirmed:true,grantsChanged:false});}
    if (status !== "Active") {
      await c.query(
        "update ab.sessions set expires_at=now() where user_id=$1",
        [realId],
      );
      await c.query(
        "with recursive issuers(id) as (select $1::uuid union select g.user_id from ab.permission_grants g join issuers i on g.issuer_id=i.id where g.revoked_at is null) update ab.permission_grants set revoked_at=now() where issuer_id in(select id from issuers)",
        [realId],
      );
    }
    await audit(
      c,
      s.tenant_id,
      s.user_id,
      id ? "updated" : "created",
      "user",
      realId,
      Object.keys(saved).filter(
        (k) =>
          !["id", "revision"].includes(k) &&
          JSON.stringify(saved[k]) !== JSON.stringify(previous?.[k]),
      ),
    );
    if(ticket)await enrollment.complete(c,s,ticket);
    return {
      id: realId,
      ...(!id && m.policy.can(s.user_id, "attachments", saved)
        ? {
            enrollmentUploadToken: cipher.seal({
              kind: "initial-user-files",
              tenant: s.tenant_id,
              actor: s.user_id,
              user: realId,
              session: sha(s.sid),
              expiresAt: Date.now() + 5 * 60 * 1000,
            }),
          }
        : {}),
    };
  };
  app.post("/api/users", call(userSave));
  app.patch("/api/users/:id", call(userSave));
  // Owner-controlled overrides are opt-in; no existing user, role or grant is rewritten on deploy.
  app.patch('/api/users/:id/company-permissions',call(async(c,m,s,req)=>{
    requireOk(m.actor.roleId==='owner');const id=uuid(req.params.id),target=m.state.users.find((u:any)=>u.id===id);requireOk(target,404,'notFound');requireOk(target.roleId!=='owner'&&id!==s.user_id,403,'ownerProtected');
    const parsed=z.object({revision:z.number().int(),edit:z.enum(['inherit','allow','deny']),activate:z.enum(['inherit','allow','deny']),deactivate:z.enum(['inherit','allow','deny'])}).strict().safeParse(req.body);requireOk(parsed.success,422,'invalid');if(!parsed.success)throw Error('unreachable');assertRevision(target.revision,parsed.data.revision);
    const next={edit:parsed.data.edit,activate:parsed.data.activate,deactivate:parsed.data.deactivate};const result=await c.query("update ab.users set data=jsonb_set(data,'{companyPermissions}',$2::jsonb),revision=revision+1,updated_at=now() where id=$1 and revision=$3",[id,JSON.stringify(next),target.revision]);requireOk(result.rowCount===1,409,'revisionConflict');await audit(c,s.tenant_id,s.user_id,'company_permissions_updated','user',id,Object.keys(next).filter(k=>(target.companyPermissions?.[k]||'inherit')!==next[k as keyof typeof next]));return {id};
  }));
  app.post(
    "/api/users/:id/grants",
    call(async (c, m, s, req) => {
      requireOk(m.actor.roleId==='owner',403,'ownerOnly');
      const target = uuid(req.params.id);
      const grant=bounded(req.body);
      if(m.policy.companyActions.includes(grant.action))
        requireOk((await jobPermissionCatalog(c,m)).includes(grant.action),422,'invalidJobPermission');
      m.policy.grant(s.user_id, target, grant);
      const next = m.getNextGrants() || [];
      for (const row of next) {
        if (!z.uuid().safeParse(row.entry.id).success) {
          const g = row.entry,
            id = randomUUID(),
            scope = g.scope;
          await c.query(
            "insert into ab.permission_grants(id,tenant_id,user_id,issuer_id,permission_id,scope_type,company_id,department_id,manager_id,delegable)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
            [
              id,
              s.tenant_id,
              row.userId,
              g.issuer,
              g.action,
              scope.type,
              scope.type === "company" ? scope.id : null,
              scope.type === "department" ? scope.id : null,
              scope.type === "reports" ? scope.id : null,
              g.delegable,
            ],
          );
          await audit(c, s.tenant_id, s.user_id, "granted", "user", target, [
            g.action,
            scope.type,
          ]);
        }
      }
      return { ok: true };
    }),
  );
  app.post(
    "/api/users/:id/revoke",
    call(async (c, m, s, req) => {
      requireOk(m.actor.roleId==='owner',403,'ownerOnly');
      const target = uuid(req.params.id);
      const grantId=uuid((req.body as any).grantId);
      requireOk(!Object.values((await jobPermissionStore(c)).employees[target]?.managed||{}).includes(grantId),422,'useJobPermissionException');
      m.policy.revoke(s.user_id,target,grantId);
      const remaining = (m.getNextGrants() || []).map((g: any) => g.entry.id);
      await c.query(
        "update ab.permission_grants set revoked_at=now() where revoked_at is null and not(id=any($1::uuid[]))",
        [remaining],
      );
      await audit(c, s.tenant_id, s.user_id, "revoked", "user", target, [
        "grants",
      ]);
      return { ok: true };
    }),
  );
  app.get(
    "/api/audit",
    call(async (c, m, s, req) => {
      requireOk(m.actor.roleId === "owner");
      return (
        await c.query(
          "select id,actor_id,actor_type,action,entity_type,entity_id,fields,created_at from ab.audit_events order by created_at desc limit 500",
        )
      ).rows.map(r=>companyAuditView(cipher,r,true));
    }),
  );
  // Explicit ownership FKs; no generic ownerId that can point outside the tenant/account.
  app.get(
    "/api/documents",
    call(async (c, m, s, req) => {
      const q = req.query as any,
        owner = {
          company_id: q.companyId ? uuid(q.companyId) : null,
          bank_account_id: q.bankAccountId ? uuid(q.bankAccountId) : null,
          user_id: q.userId ? uuid(q.userId) : null,
        };
      requireOk(
        Object.values(owner).filter(Boolean).length === 1,
        422,
        "invalid",
      );
      documentRight(m, owner, false);
      return (
        await c.query(
          `select d.*,exists(select 1 from ab.audit_events a where a.entity_type='document' and a.entity_id=d.id::text and a.action='attachment_withdrawn') withdrawn,v.id version_id,v.version,v.original_name,v.mime,v.size,v.scan_status,v.title version_title,v.description version_description,v.document_date version_date,v.category version_category,v.parent_version_id from ab.documents d join ab.document_versions v on v.document_id=d.id where d.company_id=$1 or d.bank_account_id=$2 or d.user_id=$3 order by d.created_at,v.version`,
          Object.values(owner),
        )
      ).rows.map((r) => ({
        id: r.id,
        versionId: r.version_id,
        withdrawn:r.withdrawn,
        version: r.version,
        title: r.version_title,
        description: r.version_description,
        category: r.version_category,
        date: r.version_date,
        parentVersionId: r.parent_version_id,
        relatedId: r.related_id,
        name: r.original_name,
        mime: r.mime,
        size: r.size,
        scanStatus: r.scan_status,
        createdBy: r.created_by,
        createdAt: r.created_at,
      })).filter(r=>q.history==='true'||!r.withdrawn);
    }),
  );
  app.post(
    "/api/documents",
    call(async (c, m, s, req) => {
      const d = z
        .object({
          companyId: z.uuid().optional(),
          bankAccountId: z.uuid().optional(),
          userId: z.uuid().optional(),
          depositSlip:z.literal(true).optional(),
          investorAgreementId:z.uuid().optional(),
          investorProfileId:z.uuid().optional(),
          category: z.enum([
            "original",
            "annex",
            "amendment",
            "correspondence",
            "other",
            "tradeLicense",
            "establishmentCard",
            "labourCard",
            "photo",
            "idFront",
            "idBack",
            "passport",
            "contract",
            "driving",
            "investorEvidence",
          ]),
          title: z.string().trim().min(1).max(200),
          description: z.string().max(4000).default(""),
          date: z.string(),
          parentId: z.uuid().nullable().optional(),
          parentVersionId: z.uuid().nullable().optional(),
          relation: z.enum(["related", "version"]).default("related"),
          enrollmentToken: z.string().max(4096).optional(),
          name: z.string().min(1).max(200),
          mime: z.string(),
          base64: z.string().min(4).max(13981016),
        })
        .strict()
        .parse(req.body);
      const owner:any = {
        company_id: d.companyId || null,
        bank_account_id: d.bankAccountId || null,
        user_id: d.userId || null,
      };
      requireOk(
        Object.values(owner).filter(Boolean).length === 1,
        422,
        "invalid",
      );
      let investorEvidence:any=null;requireOk(d.category==='investorEvidence'?!!d.investorAgreementId&&!d.companyId&&!d.bankAccountId&&!!d.userId:!d.investorAgreementId,422,'investorEvidenceContextRequired');if(d.category==='investorEvidence'){investorEvidence=await investorEvidenceUpload(c,m,d.investorAgreementId!,d.userId!,d.parentId);owner.investor_evidence=true;owner.category=d.category;}
      let linkedEmployeeForDocuments:any=null;if(owner.user_id&&d.category!=='investorEvidence'&&(await c.query("select to_regclass('ab.hr_employees') ok")).rows[0].ok){const linked=(await c.query('select * from ab.hr_employees where user_id=$1',[owner.user_id])).rows[0];linkedEmployeeForDocuments=linked;if(linked){requireOk(hrRight(m,'document_update',linked.company_id)||linked.user_id===m.actor.id,403,'employeeDocumentsRequired');requireOk(d.relation==='version'&&d.parentId&&d.parentVersionId,409,'employeeProfileRequired');}}
      let initialEnrollment = false;
      if (
        owner.user_id &&
        d.enrollmentToken &&
        [
          "photo",
          "idFront",
          "idBack",
          "passport",
          "contract",
          "driving",
        ].includes(d.category)
      ) {
        try {
          const cap = cipher.open(d.enrollmentToken);
          initialEnrollment =
            cap.kind === "initial-user-files" &&
            cap.tenant === s.tenant_id &&
            cap.actor === s.user_id &&
            cap.user === owner.user_id &&
            cap.session === sha(s.sid) &&
            cap.expiresAt > Date.now();
          if (initialEnrollment) {
            const old = await c.query(
              "select id from ab.documents where user_id=$1 and category=$2",
              [owner.user_id, d.category],
            );
            initialEnrollment = !old.rowCount && !d.parentId;
          }
        } catch {
          initialEnrollment = false;
        }
      }
      if(d.depositSlip){
        requireOk(d.bankAccountId&&!d.enrollmentToken&&!d.investorProfileId&&!d.parentId&&!d.parentVersionId&&d.relation==='related'&&
          d.category==='other'&&!d.description&&['image/png','image/jpeg','application/pdf'].includes(d.mime),422,'invalidFile');
        requireOk(await canAttachSlip(c,cipher,m,d.bankAccountId),403,'denied');
        d.title='Deposit slip';
      }else documentRight(m, owner, true, initialEnrollment);
      requireOk(BankPolicy.validDate(d.date), 422, "invalidDate");
      const file = Buffer.from(d.base64, "base64");
      const used = Number(
        (
          await c.query(
            "select coalesce(sum(size),0) bytes from ab.document_versions",
          )
        ).rows[0].bytes,
      );
      requireOk(
        used + file.length <= 100 * 1024 * 1024,
        413,
        "storageQuotaReached",
      );
      requireOk(
        file.length > 0 && file.length <= 10 * 1024 * 1024,
        422,
        "invalidFile",
      );
      const allowed = [
        "application/pdf",
        "image/png",
        "image/jpeg",
        "image/webp",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      ];
      requireOk(allowed.includes(d.mime), 422, "invalidFile");
      if (owner.user_id) {
        const legacyCategoryVersion=linkedEmployeeForDocuments&&d.parentId&&(await c.query('select 1 from ab.documents where id=$1 and user_id=$2 and category=$3',[d.parentId,owner.user_id,d.category])).rowCount;
        requireOk(
          ([
            "photo",
            "idFront",
            "idBack",
            "passport",
            "contract",
            "driving",
            "investorEvidence",
          ].includes(d.category)||!!legacyCategoryVersion) &&
            file.length <= 5 * 1024 * 1024 &&
            ["application/pdf", "image/png", "image/jpeg"].includes(d.mime),
          422,
          "invalidFile",
        );
        if (d.category === "photo")
          requireOk(
            ["image/png", "image/jpeg"].includes(d.mime),
            422,
            "invalidFile",
          );
      } else if (owner.bank_account_id)
        requireOk(
          [
            "original",
            "annex",
            "amendment",
            "correspondence",
            "other",
          ].includes(d.category),
          422,
          "invalidDocument",
        );
      const signature =
        d.mime === "application/pdf"
          ? file.subarray(0, 5).toString() === "%PDF-"
          : d.mime === "image/png"
            ? file.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
            : d.mime === "image/jpeg"
              ? file[0] === 255 && file[1] === 216
              : d.mime === "image/webp"
                ? file.subarray(0, 4).toString() === "RIFF" &&
                  file.subarray(8, 12).toString() === "WEBP"
                : file[0] === 80 && file[1] === 75;
      requireOk(signature, 422, "invalidFile");
      if(d.investorProfileId){
        requireOk(m.actor.roleId==='owner'&&owner.user_id===s.user_id&&!d.parentId&&!d.parentVersionId&&!d.investorAgreementId,403,'investorDocumentOwnerRequired');
        requireOk((await c.query('select id from ab.investor_profiles where id=$1',[d.investorProfileId])).rowCount,404,'notFound');
        await investorProfileLock(c,d.investorProfileId);
        const same=(await c.query("select v.document_id id,v.id version_id,v.version,v.scan_status from ab.audit_events a join ab.document_versions v on v.document_id::text=a.entity_id where a.entity_type='document' and a.action='investor_profile_uploaded' and a.fields @> $1::text[] order by v.created_at limit 1",[['profile:'+d.investorProfileId,'sha256:'+sha(file)]])).rows[0];
        if(same)return {id:same.id,versionId:same.version_id,version:same.version,scanStatus:same.scan_status,duplicate:true};
      }
      let parent: any;
      if (d.parentId) {
        parent = (
          await c.query("select * from ab.documents where id=$1", [d.parentId])
        ).rows[0];
        requireOk(
          parent &&
            parent.company_id === owner.company_id &&
            parent.bank_account_id === owner.bank_account_id &&
            parent.user_id === owner.user_id,
          422,
          "invalidParent",
        );
      }
      let parentVersion: any;
      if (parent) {
        parentVersion = d.parentVersionId
          ? (
              await c.query(
                "select id,document_id from ab.document_versions where id=$1",
                [d.parentVersionId],
              )
            ).rows[0]
          : (
              await c.query(
                "select id,document_id from ab.document_versions where document_id=$1 order by version desc limit 1",
                [parent.id],
              )
            ).rows[0];
        requireOk(
          parentVersion && parentVersion.document_id === parent.id,
          422,
          "invalidParent",
        );
      } else requireOk(!d.parentVersionId, 422, "invalidParent");
      if (d.relation === "version") requireOk(parent, 422, "invalidParent");
      const documentId = d.relation === "version" ? parent.id : randomUUID(),
        versionId = randomUUID();
      let version = 1;
      if (d.relation === "version")
        version =
          Number(
            (
              await c.query(
                "select max(version) n from ab.document_versions where document_id=$1",
                [documentId],
              )
            ).rows[0].n,
          ) + 1;
      const scan = options.scan ? await options.scan(file, d.mime) : "pending";
      requireOk(scan !== "rejected", 422, "fileRejected");
      const key = `${s.tenant_id}/${documentId}/${versionId}`;
      await objects.put(
        key,
        Buffer.from(cipher.seal({ bytes: file.toString("base64") })),
      );
      if (d.relation !== "version")
        await c.query(
          "insert into ab.documents(id,tenant_id,company_id,bank_account_id,user_id,category,title,description,document_date,related_id,created_by)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
          [
            documentId,
            s.tenant_id,
            owner.company_id,
            owner.bank_account_id,
            owner.user_id,
            d.category,
            d.title,
            d.description,
            d.date,
            parent?.id || null,
            s.user_id,
          ],
        );
      await c.query(
        "insert into ab.document_versions(id,tenant_id,document_id,version,storage_key,original_name,mime,size,sha256,scan_status,created_by,title,description,document_date,category,parent_version_id)values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)",
        [
          versionId,
          s.tenant_id,
          documentId,
          version,
          key,
          d.name,
          d.mime,
          file.length,
          sha(file),
          scan,
          s.user_id,
          d.title,
          d.description,
          d.date,
          d.category,
          parentVersion?.id || null,
        ],
      );
      await audit(
        c,
        s.tenant_id,
        s.user_id,
        "uploaded",
        "document",
        documentId,
        ["version", String(version), d.category],
      );
      if(d.investorProfileId)await audit(c,s.tenant_id,s.user_id,'investor_profile_uploaded','document',documentId,['profile:'+d.investorProfileId,'sha256:'+sha(file)]);
      if(investorEvidence)await recordInvestorEvidence(c,m,s,cipher,investorEvidence,documentId,versionId);
      await indexDocumentText(c,cipher,s,'version_id',versionId,file,d.mime,scan);
      return { id: documentId, versionId, version, scanStatus: scan };
    }),
  );
  app.post('/api/documents/:versionId/withdraw',call(async(c,m,s,req)=>{const body=z.object({reason:z.string().trim().min(1).max(2000)}).strict().parse(req.body);const row=(await c.query('select d.* from ab.documents d join ab.document_versions v on v.document_id=d.id where v.id=$1',[uuid(req.params.versionId)])).rows[0];requireOk(row,404,'notFound');row.investor_registry=await investorRegistryDocumentRead(c,m,row.id);if(row.category==='investorEvidence')row.investor_evidence=await investorEvidenceRead(c,m,row.id);documentRight(m,row,true);return withdrawAttachment(c,s.tenant_id,s.user_id,'document',row.id,body.reason);}));
  app.get("/api/documents/:versionId/file", async (req, reply) => {
    const s = await session(req);
    const result = await transaction(
      pool,
      s.tenant_id,
      s.user_id,
      async (c) => {
        const m = await model(c, s.user_id, cipher),
          row = (
            await c.query(
              "select d.*,v.storage_key,v.original_name,v.mime,v.sha256,v.scan_status from ab.document_versions v join ab.documents d on d.id=v.document_id where v.id=$1",
              [uuid((req.params as any).versionId)],
            )
          ).rows[0];
        requireOk(row, 404, "notFound");
        row.investor_registry=await investorRegistryDocumentRead(c,m,row.id);if(row.category==='investorEvidence')row.investor_evidence=await investorEvidenceRead(c,m,row.id);
        documentRight(m, row, false);
        requireOk(row.scan_status === "clean", 423, "fileQuarantined");
        const encrypted = await objects.get(row.storage_key),
          bytes = Buffer.from(
            cipher.open(encrypted.toString()).bytes,
            "base64",
          );
        requireOk(sha(bytes) === row.sha256, 502, "integrityFailed");
        await audit(
          c,
          s.tenant_id,
          s.user_id,
          "downloaded",
          "document",
          row.id,
        );
        return { bytes, row };
      },s.viewAs?{readOnly:true,auditActor:s.viewAs.ownerId}:undefined,
    );
    // Authorization, scan status and integrity are checked before every byte-range response.
    reply.header('Cache-Control','private, no-store').header('Accept-Ranges','bytes');
    let bytes=result.bytes;
    const range=req.headers.range;
    if(range){
      const match=/^bytes=(\d+)-(\d*)$/.exec(range);
      const start=match?Number(match[1]):-1,end=match&&match[2]?Number(match[2]):bytes.length-1;
      if(!match||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>=bytes.length||end<start)return reply.code(416).header('Content-Range','bytes */'+bytes.length).send();
      const last=Math.min(end,bytes.length-1);
      reply.code(206).header('Content-Range',`bytes ${start}-${last}/${bytes.length}`);
      bytes=bytes.subarray(start,last+1);
    }
    reply.header('Content-Length',bytes.length);
    reply
      .header("Content-Security-Policy", "sandbox; default-src 'none'")
      .header("Content-Type", result.row.mime)
      .header(
        "Content-Disposition",
        "attachment; filename*=UTF-8''" +
          encodeURIComponent(result.row.original_name),
      )
      .send(bytes);
  });
  if (options.serveFrontend !== false) {
    const root = fileURLToPath(new URL("../../", import.meta.url));
    app.get("/runtime-config.js", async (_, reply) =>
      reply
        .type("application/javascript")
        .header("Cache-Control", "no-store")
        .send('window.AB_CONFIG='+JSON.stringify({central:true,...(options.communicationSandbox?{communicationSandbox:true}:live?{communicationLive:true}:{}),demoBanking:options.demoBankingMode===true})+';'),
    );
    // Explicit public allowlist: never serve backend/, migrations, .env, .git or node_modules.
    // Only renderer assets from the pinned installed package are exposed; no arbitrary node_modules access.
    const pdfBuild:Record<string,string>={'pdf.mjs':'pdf.min.mjs','pdf.worker.mjs':'pdf.worker.min.mjs','pdf.renderer.mjs':'pdf.renderer.min.mjs'};
    app.get('/assets/pdfjs/:file',async(req:any,reply)=>{const name=pdfBuild[req.params.file];if(!name)return reply.code(404).send();return reply.type('application/javascript').send(await readFile(join(root,'node_modules/pdfjs-dist/build',name)));});
    app.get('/assets/pdfjs/:kind/:file',async(req:any,reply)=>{const {kind,file}=req.params;if(!['cmaps','standard_fonts'].includes(kind)||!/^[a-zA-Z0-9_.-]+\.(bcmap|pfb|ttf)$/.test(file))return reply.code(404).send();try{return reply.type('application/octet-stream').send(await readFile(join(root,'node_modules/pdfjs-dist',kind,file)));}catch{return reply.code(404).send();}});
    const publicFiles = [
      "index.html",
      "app.js",
      "styles.css",
      "area-reference.js",
      "company-documents.js",
      "bank-accounts.js",
      "user-management.js",
      "demo-credentials.js",
      "auth-flows.js",
      "central-client.js",
      "register-tools.js",
      "attachment-viewer.js",
      "vehicle-policy.js",
      "vehicles.js",
      "customer-policy.js",
      "customers.js",
      "customer-workspace-ui.js",
      "customer-requests-ui.js",
      "finance-policy.js",
      "finance-workbench.js",
      "ledger-policy.js",
      "ledger-ui.js",
      "receivables-ui.js",
      "financial-package-ui.js",
      "personnel-policy.js",
      "personnel-ui.js",
      "business-centers.js",
      "center-forms.js",
      "view-as-ui.js",
      "collection-ui.js",
      "dashboard-ui.js",
      "group-agents-ui.js",
      "my-work-ui.js",
      "reports-ui.js",
      "communication.js", "communication-worker.js",
      "communications-ui.js",
      "record-links.js",
      "marketing-ui.js",
      "contracting-companies-ui.js",
      "data-import-ui.js",
      "investors-ui.js",
      "investor-registry-ui.js",
      "workspace-ui.js",
      "floating-records.js",
      "data/uae-areas.js",
      "assets/Untitled.png",
      "assets/logo.svg",
      "assets/libphonenumber-max.js",
    ];
    const send = async (file: string, reply: any) => {
      const types: Record<string, string> = {
        ".html": "text/html; charset=utf-8",
        ".js": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".png": "image/png",
        ".svg": "image/svg+xml",
        ".pdf": "application/pdf",
      };
      return reply
        .type(types[extname(file)] || "application/octet-stream")
        .send(await readFile(join(root, file)));
    };
    app.get("/", async (_, reply) => send("index.html", reply));
    for (const file of publicFiles)
      app.get("/" + file, async (_, reply) => send(file, reply));
  }
  return app;
}
