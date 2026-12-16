/**
 * Sends a burst of requests to a running server and prints what the rate limiter did with each one.
 * Start the server first (`npm run dev`).
 *
 * @example
 * npm run demo:rate-limit -- --client globex --method POST --count 25 --parallel
 */
import { runDemo } from "./rate-limit-demo/run-demo.js";

process.exitCode = await runDemo(process.argv.slice(2), console);
