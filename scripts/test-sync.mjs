import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

// Only used by test-review.mjs on the disposable local_test database.
export function syncFixture() {
  const source = "int main() { return 42; }";
  let mode = "idle";
  const pages = [];
  const handle = "local_test";
  const catalogEntry = { contestId: 93001, index: "A", name: "Catalog sample", rating: 1200, tags: ["math","dp","dp"] };
  const ratings = [];
  const dashboard = "dashboard?history=0&coverage=0";

  function respond(req, res) {
    const { pathname, searchParams } = new URL(req.url, "http://127.0.0.1");
    res.setHeader("content-type", "application/json");
    const ok = result => res.end(JSON.stringify({ status: "OK", result }));
    if (pathname === "/api/user.info") return ok([{ handle, rating: 1200 }]);
    if (pathname === "/api/user.rating") return ok(ratings);
    if (pathname === "/api/problemset.problems") {
      if (mode === "invalidCatalog") return ok({ problems: [{ ...catalogEntry, index: "!" }] });
      return ok({ problems: [catalogEntry, { ...catalogEntry, contestId: 1001, rating: null },
        { ...catalogEntry, contestId: 1002, tags: ["dp"] }] });
    }
    if (pathname !== "/api/user.status" || mode === "idle") return res.writeHead(404).end();
    const signed = searchParams.has("apiSig");
    pages.push({ signed, from: searchParams.get("from"), count: searchParams.get("count"),
      sources: searchParams.get("includeSources"), key: searchParams.get("apiKey") });
    if (signed && mode === "fallback")
      return res.end(JSON.stringify({ status: "FAILED", comment: "private failure detail" }));
    const sample = {
      id: 5005, problem: { contestId: 90001, index: "B" }, verdict: "OK",
      programmingLanguage: "GNU C++17", creationTimeSeconds: Math.floor(Date.now() / 1000) - 2700,
      author: { members: [{ handle: "LOCAL_TEST" }] },
    };
    if (mode === "malformed") return ok([sample, { id: 93002 }]);
    if (mode === "gap" || mode === "continuous") {
      const from = Number(searchParams.get("from"));
      const count = Number(searchParams.get("count"));
      const entry = id => ({...sample, id, verdict:"WRONG_ANSWER", problem:{contestId:93001, index:"A"}});
      if (from === 1) return ok(Array.from({length:count}, (_, i) => entry(94001 - i)));
      if (mode === "gap") return ok([entry(93001)]);
      return ok([...Array.from({length:10}, (_, i) => entry(94002 - from - i)), entry(93001)]);
    }
    if (mode === "sparse") {
      const from = Number(searchParams.get("from"));
      const count = Number(searchParams.get("count"));
      return ok(Array.from({length: Math.min(count, Math.max(0, 551 - from))}, (_, index) => {
        const id = 93002 - from - index;
        return { ...sample, id, problem: {contestId: 93001, index: "A"}, verdict: "WRONG_ANSWER",
          ...(id === 92501 ? {sourceCode: source} : {}),
          ...(id === 92500 ? {author: {members: [{handle:"someone_else"}]}, sourceCode: "not ours"} : {}) };
      }));
    }
    return ok([
      { ...sample, id: 93001, problem: { contestId: 93001, index: "A" },
        verdict: mode === "fallback" ? "TESTING" : "WRONG_ANSWER",
        author: { members: [{ handle: "someone_else" }] }, sourceCode: "unrelated" },
      { ...sample, ...(signed ? { sourceBase64: Buffer.from(source).toString("base64") } : { source: "public" }) },
    ]);
  }

  async function verify(api, review, calls, manualText, fixtureSql) {
    async function settled() {
      for (let i = 0; i < 240; ++i) {
        const state = await api(dashboard);
        if (!state.job.running) return state;
        await delay(100);
      }
      assert.fail("Local sync timed out");
    }

    await settled();
    mode = "fallback";
    await api("sources", { key: "mock-key", secret: "mock-secret" });
    const fallback = await settled();
    assert.equal(fallback.sync.sources.status, "failed");
    assert.doesNotMatch(JSON.stringify(fallback), /mock-key|mock-secret|private failure detail/);
    assert.equal(fallback.sync.submissions.status, "ready");
    assert.equal(fallback.sync.submissions.checkpoint.watermark, 93001);
    const list = "records?type=submissions&page=1";
    const missingAC = list + "&q=5005&verdict=ac&source=missing";
    const pending = await api(missingAC);
    assert.equal(pending.entries.length, 1);
    assert.equal(pending.entries[0].hasSource, false);
    await api(list + "&source=invalid", undefined, 400);
    assert.deepEqual(pages.slice(0, 2), [
      { signed: true, from: "1", count: "100", sources: "true", key: "mock-key" },
      { signed: false, from: "1", count: "500", sources: null, key: null },
    ]);
    await review(3, { status: "insufficient" }, "insufficient", undefined, "1", manualText);
    assert.equal(calls.at(-1).input.truth.submissions.withSource, 0);

    mode = "recover";
    pages.length = 0;
    await api("sync", {});
    const recovered = await settled();
    assert.equal(recovered.sync.sources.status, "ready");
    assert.deepEqual(pages.map(p => p.signed), [true]);
    const checkpoint = recovered.sync.sources.checkpoint;
    assert.equal(checkpoint.coverage.cached, 6);
    assert.ok(checkpoint.coverage.total > checkpoint.coverage.cached);
    const cached = await api(list + "&source=cached");
    assert.equal(cached.entries.length, checkpoint.coverage.cached);
    assert.ok(cached.entries.every(entry => entry.hasSource));
    assert.ok(cached.entries.some(entry => entry.id === "5005"));
    assert.doesNotMatch(JSON.stringify(cached), /return 42|source_bytes|sourceCode|sourceBase64/);
    assert.equal((await api(missingAC)).entries.length, 0);
    let missing = 0;
    for (let page = 1; page < 10; ++page) {
      const result = await api("records?type=submissions&source=missing&page=" + page);
      assert.ok(result.entries.every(entry => entry.hasSource === false));
      missing += result.entries.length;
      if (!result.more) break;
    }
    assert.equal(missing + cached.entries.length, checkpoint.coverage.total);
    assert.equal((await api("records?type=backlog&page=1&q=93001A")).total, 1);
    const beforeRead = calls.length;
    const refreshed = await api("review?id=1&position=3");
    assert.deepEqual(refreshed.currentSubmissions, [{ id: "5005", verdict: "OK", hasSource: true }]);
    assert.equal(refreshed.perception.truth.submissions.timeline[0].hasSource, false);
    assert.doesNotMatch(JSON.stringify(refreshed), /return 42/);
    assert.equal(calls.length, beforeRead);
    const updated = await review(3, { status: "insufficient" }, "insufficient", undefined, "1", manualText, refreshed.attempt);
    assert.equal(updated.perception.truth.submissions.timeline[0].hasSource, true);
    const data = calls.at(-1).input.truth.submissions;
    assert.equal(data.firstSubmissionSource.source, source);
    assert.equal(data.firstAcceptedSource.sameAsFirstSubmission, true);

    mode = "malformed";
    await api("sync", {});
    const failed = await settled();
    assert.equal(failed.sync.sources.status, "failed");
    assert.equal(failed.sync.submissions.status, "failed");
    assert.deepEqual(failed.sync.sources.checkpoint, checkpoint);
    assert.equal(failed.sync.submissions.checkpoint.watermark, 93001);
    assert.equal((await api("records?type=backlog&page=1&q=93001A")).total, 1);
    console.log("Signed sync, public fallback, source recovery and malformed-page checks passed.");

    // The first 500 records include many cached pages. Missing sources at
    // ranks 501 and 502 should need a single additional signed request.
    fixtureSql(`UPDATE submissions SET verdict='SKIPPED' WHERE profile_id=1 AND verdict IS NULL;
      INSERT INTO submissions(cf_submission_id,profile_id,cf_contest_id,cf_problem_index,submitted_at,
                              programming_language,verdict)
      SELECT id,1,93001,'A',now()-interval '1 day','C++','WRONG_ANSWER' FROM generate_series(92452,93000) id;
      INSERT INTO submission_sources(cf_submission_id,source_bytes)
      SELECT id,convert_to('cached','UTF8') FROM generate_series(92452,93000) id WHERE id NOT IN (92501,92500)`);
    mode = "sparse";
    pages.length = 0;
    const beforeRepair = calls.length;
    await api("sync", {});
    const repaired = await settled();
    assert.equal(repaired.sync.sources.status, "ready", repaired.sync.sources.error);
    assert.deepEqual(pages.map(p => [p.signed,p.from]), [[true,"1"],[true,"491"]]);
    assert.equal(repaired.sync.sources.checkpoint.repair.checked, 2);
    assert.equal(repaired.sync.sources.checkpoint.repair.recovered, 1);
    assert.equal(repaired.sync.sources.checkpoint.coverage.cached, checkpoint.coverage.cached + 548);
    assert.equal(repaired.sync.submissions.checkpoint.repair, undefined);
    assert.equal((await api(list + "&source=cached&q=92501")).entries[0].id, "92501");
    assert.equal((await api(list + "&source=missing&q=92500")).entries[0].id, "92500");
    assert.equal(calls.length, beforeRepair);
    console.log("Sparse historical repair and ownership checks passed in two signed requests.");

    // Both signed and public scans must refuse an apparently final page
    // that skips the expected overlap, even when it reaches the watermark.
    mode = "gap";
    pages.length = 0;
    await api("sync", {});
    const gap = await settled();
    for (const scope of ["sources", "submissions"]) {
      assert.equal(gap.sync[scope].status, "failed");
      assert.match(gap.sync[scope].error, /缺口/);
      assert.equal(gap.sync[scope].checkpoint.watermark, 93001);
    }
    assert.deepEqual(pages.map(p => p.from), ["1","91","1","451"]);
    mode = "continuous";
    pages.length = 0;
    await api("sync", {});
    const caughtUp = await settled();
    assert.equal(caughtUp.sync.sources.status, "ready", caughtUp.sync.sources.error);
    assert.equal(caughtUp.sync.submissions.checkpoint.watermark, 94001);
    assert.deepEqual(pages.map(p => p.from), ["1","91"]);
    assert.equal(calls.length, beforeRepair);
    console.log("Signed and public pagination gap protection and retry checks passed.");

    const refreshCatalog = async () => {
      fixtureSql("UPDATE sync_states SET last_success_at=now()-interval '2 days' WHERE scope='catalog'");
      await api("sync", {});
      return (await settled()).sync.catalog;
    };
    ratings.push({ contestId: 93001, contestName: "Sync sample", rank: 75,
      oldRating: 1150, newRating: 1200, ratingUpdateTimeSeconds: 1700000000 });
    fixtureSql(`UPDATE problems SET in_catalog=false WHERE contest_id=1002;
      CREATE TABLE test_catalog_ids AS SELECT contest_id,id FROM problems WHERE contest_id IN (1001,1002,1003)`);
    assert.equal((await refreshCatalog()).status, "ready");
    fixtureSql(`DO $$ BEGIN
      IF (SELECT count(*) FROM problems WHERE in_catalog)<>3 OR
         (SELECT count(*) FROM test_catalog_ids JOIN problems USING(contest_id,id))<>3 OR
         NOT EXISTS (SELECT 1 FROM problems WHERE contest_id=1001 AND in_catalog AND rating IS NULL
                     AND title='Catalog sample' AND tags=ARRAY['dp','math']) OR
         NOT EXISTS (SELECT 1 FROM problems WHERE contest_id=1002 AND in_catalog) OR
         NOT EXISTS (SELECT 1 FROM problems WHERE contest_id=1003 AND NOT in_catalog) OR
         NOT EXISTS (SELECT 1 FROM submissions s JOIN problems p ON p.id=s.problem_id
                     WHERE s.cf_submission_id=93001 AND p.contest_id=93001) THEN
        RAISE EXCEPTION 'Catalog update lost IDs, tags, availability or submission links';
      END IF;
    END $$;
    CREATE TABLE test_catalog_versions AS SELECT id,xmin::text AS version FROM problems;
    CREATE TABLE test_rating_versions AS SELECT contest_id,xmin::text AS version FROM rating_changes`);
    catalogEntry.tags = ["dp","math"];
    assert.equal((await refreshCatalog()).status, "ready");
    fixtureSql(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM test_rating_versions v JOIN rating_changes r USING(contest_id)
                     WHERE r.contest_id=93001 AND r.rank=75 AND v.version=r.xmin::text) THEN
        RAISE EXCEPTION 'Identical rating history was lost or rewritten';
      END IF;
    END $$`);
    ratings[0].rank = 72;
    mode = "invalidCatalog";
    assert.equal((await refreshCatalog()).status, "failed");
    fixtureSql(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM rating_changes WHERE contest_id=93001 AND rank=72) THEN
        RAISE EXCEPTION 'Changed contest rank was not imported';
      END IF;
      IF EXISTS (SELECT 1 FROM test_catalog_versions v FULL JOIN problems p USING(id)
                 WHERE v.version IS DISTINCT FROM p.xmin::text) THEN
        RAISE EXCEPTION 'Identical or invalid catalog rewrote existing rows';
      END IF;
    END $$`);
    console.log("Catalog changes, stable IDs, unchanged rows and invalid imports passed.");
  }
  return { respond, verify };
}
