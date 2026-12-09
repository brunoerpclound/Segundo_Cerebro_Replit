import { randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import { enrichDocument } from "./document-ai.js";

const maxAttempts = 4;
const leaseSeconds = 150;
const extractionTimeout = 30_000;
const limit = (name, fallback, max) => {
  const value = Number(process.env[name] || fallback);
  if (!Number.isInteger(value) || value < 1 || value > max)
    throw Error(name + " deve ser inteiro entre 1 e " + max + ".");
  return value;
};

export async function prepareProcessing(query) {
  await query(`
    CREATE TABLE IF NOT EXISTS processing_jobs (
      tenant_id bigint NOT NULL REFERENCES tenants(id),
      item_id uuid NOT NULL,
      status text NOT NULL DEFAULT 'queued',
      attempts int NOT NULL DEFAULT 0,
      available_at timestamptz NOT NULL DEFAULT now(),
      created_at timestamptz NOT NULL DEFAULT now(),
      started_at timestamptz,
      lease_until timestamptz,
      claim_id uuid,
      outcome text,
      extracted_text text,
      error_code text,
      PRIMARY KEY(tenant_id,item_id)
    )
  `);
  await query("CREATE INDEX IF NOT EXISTS processing_pending ON processing_jobs (available_at, created_at) WHERE status IN ('queued','retry','running')");
  await query("CREATE INDEX IF NOT EXISTS processing_tenant_activity ON processing_jobs (tenant_id, started_at DESC NULLS LAST)");
  await query("CREATE TABLE IF NOT EXISTS processing_scheduler (id int PRIMARY KEY)");
  await query("INSERT INTO processing_scheduler VALUES (1) ON CONFLICT DO NOTHING");
  await query("ALTER TABLE processing_jobs ADD COLUMN IF NOT EXISTS ai_result jsonb");
}

export function startProcessing(query, transaction, batchSize) {
  const globalLimit = limit("SC_PROCESSING_CONCURRENCY", 4, 32);
  const tenantLimit = limit("SC_PROCESSING_PER_TENANT", Math.min(2, globalLimit), globalLimit);
  let active = 0;
  let claiming = false;
  const pending = new Set();
  let claimed = 0;
  let batchError;

  function claim() {
    return transaction(async (tx) => {
      await tx("SELECT id FROM processing_scheduler WHERE id=1 FOR UPDATE");
      await tx(`UPDATE processing_jobs SET status='failed', error_code='interrupted',
        claim_id=NULL, lease_until=NULL
        WHERE status='running' AND lease_until<=now() AND attempts >= $1`,
      maxAttempts);
      return tx(`
        WITH inflight AS (
          SELECT tenant_id, count(*) AS count FROM processing_jobs
          WHERE status='running' AND lease_until>now() GROUP BY tenant_id
        ), candidate AS (
          SELECT j.tenant_id,j.item_id FROM processing_jobs j
          LEFT JOIN inflight i USING(tenant_id)
          LEFT JOIN LATERAL (
            SELECT started_at FROM processing_jobs
            WHERE tenant_id=j.tenant_id AND started_at IS NOT NULL
            ORDER BY started_at DESC LIMIT 1
          ) last_run ON true
          WHERE (j.status IN ('queued','retry') AND j.available_at<=now()
            OR j.status='running' AND j.lease_until<=now())
            AND j.attempts<$1
            AND COALESCE(i.count,0)<$2 AND (SELECT COALESCE(sum(count),0) FROM inflight)<$3
          ORDER BY COALESCE(i.count,0), last_run.started_at NULLS FIRST, j.available_at, j.created_at, j.item_id
          LIMIT 1 FOR UPDATE OF j SKIP LOCKED
        )
        UPDATE processing_jobs j SET status='running', attempts=j.attempts+1,
          started_at=now(), lease_until=now()+make_interval(secs => $4), claim_id=$5, error_code=NULL
        FROM candidate c WHERE j.tenant_id=c.tenant_id AND j.item_id=c.item_id
        RETURNING j.tenant_id,j.item_id,j.claim_id,j.attempts,j.outcome,j.extracted_text`,
      maxAttempts, tenantLimit, globalLimit, leaseSeconds, randomUUID());
    });
  }

  async function run(job) {
    const { tenant_id: tenant, item_id: item, claim_id: claimId, attempts } = job;
    let result = job.outcome && { outcome: job.outcome, text: job.extracted_text };
    let ai = {};
    let aiRetry;
    try {
      const source = await query(`
        SELECT item->>'extension' AS extension, item->>'text' AS text,
          item->>'asset' AS asset, asset.bytes, item,
          COALESCE(a.data->'inboxCatalog','[]') AS catalog,
          COALESCE(a.data->'folders','[]') AS folders,
          COALESCE((a.data->>'threshold')::int,80) AS threshold,
          a.data->'enrichment'->(item->>'brand')->'classificacao'->>'publishedText' AS preferences
        FROM tenants t JOIN accounts a ON a.id=t.workspace_owner
        CROSS JOIN LATERAL jsonb_array_elements(a.data->'queue') item
        LEFT JOIN inbox_assets asset ON $3::boolean AND asset.owner=a.id AND asset.id::text=item->>'asset'
        WHERE t.id=$1 AND item->>'id'=$2`, tenant, item, !result);
      if (!source) result = { error: "missing_item" };
      else if (!result) result = source.asset && !source.bytes
        ? { error: "missing_asset" }
        : await extract({ extension: source.extension, text: source.text, bytes: source.bytes });
      if (result.text?.trim()) {
        const checkpoint = await query(`UPDATE processing_jobs SET outcome=$4,extracted_text=$5
          WHERE tenant_id=$1 AND item_id=$2 AND claim_id=$3 RETURNING item_id`,
        tenant, item, claimId, result.outcome, result.text);
        if (!checkpoint) return;
        ai = await enrichDocument(query, transaction, job, source, result.text);
        aiRetry = Object.values(ai).find(task => task.status === "retry");
      }
    } catch {
      if (result?.outcome) {
        ai.classification ??= { status: "provider_error" };
        aiRetry = { delay: 0 };
      } else result = { error: "extraction_failed", retryable: true };
    }
    const retry = (aiRetry || result.retryable) && attempts < maxAttempts;
    if (aiRetry && !retry) {
      for (const task of Object.values(ai))
        if (task.status === "retry") task.status = "provider_error";
    }
    await query(`UPDATE processing_jobs SET status=$4, outcome=$5, extracted_text=$6,
      error_code=$7, available_at=now()+make_interval(secs => $8),
      claim_id=NULL,lease_until=NULL,ai_result=$9
      WHERE tenant_id=$1 AND item_id=$2 AND claim_id=$3`,
    tenant, item, claimId, retry ? "retry" : result.error ? "failed" : "completed",
    result.outcome ?? null, result.text ?? null, result.error ?? null,
    retry ? Math.max(5 * 2 ** (attempts - 1), aiRetry?.delay || 0) : 0, JSON.stringify(ai));
  }

  async function tick() {
    if (claiming || active >= globalLimit) return;
    claiming = true;
    try {
      while (active < globalLimit && (batchSize === undefined || claimed < batchSize)) {
        const job = await claim();
        if (!job) break;
        active++;
        claimed++;
        const task = run(job).catch(error => {
          if (batchSize !== undefined) batchError ??= error;
          console.warn("Não foi possível registrar a extração. O trabalho será retomado após a reserva expirar.");
        }).finally(() => { active--; pending.delete(task); });
        pending.add(task);
      }
    } catch (error) {
      if (batchSize !== undefined) batchError ??= error;
      console.warn("Fila de extração temporariamente indisponível.");
    } finally {
      claiming = false;
    }
  }
  if (batchSize !== undefined) return (async () => {
    const deadline = Date.now() + 120_000;
    while (claimed < batchSize && Date.now() < deadline) {
      const before = claimed;
      await tick();
      await Promise.all(pending);
      if (batchError) throw batchError;
      if (claimed === before) break;
    }
    return claimed;
  })();
  setInterval(tick, 1000).unref();
}

export function processScheduledBatch(query, transaction) {
  return startProcessing(query, transaction, limit("SC_PROCESSING_BATCH_SIZE", 16, 100));
}

function extract(source) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./document-extractor.js", import.meta.url), {
      workerData: { ...source, bytes: source.bytes ? new Uint8Array(source.bytes) : undefined },
      resourceLimits: { maxOldGenerationSizeMb: 128 },
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      worker.terminate().then(
        () => resolve({ error: "timeout", retryable: true }),
        reject,
      );
    }, extractionTimeout);
    worker.once("message", (result) => {
      clearTimeout(timer);
      if (!timedOut) resolve(result);
    });
    worker.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    worker.once("exit", () => {
      clearTimeout(timer);
      if (!timedOut) reject(Error("Extração interrompida."));
    });
  });
}
