import { configureGlobal } from "fast-check";

// A fixed seed keeps property tests repeatable (F.I.R.S.T.); a failure report names the seed and path to replay it.
configureGlobal({ seed: 20260101, numRuns: 100 });
