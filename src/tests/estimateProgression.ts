/**
 * @fileoverview r-engine harness that prints the progression estimate as JSON.
 * Run it with `test/runProgressionEstimate.js`, which turns the report into the dashboard's CSV files.
 */

import { HttpService } from "@rbxts/services";
import { Server } from "shared/api/APIExpose";
import manuallyIgniteFlamework from "shared/hamster/manuallyIgniteFlamework";
import Sandbox from "shared/Sandbox";
import preparePlace from "tests/place";

interface HarnessContext {
    /** Real seconds elapsed. Only available with `--host-clock`. */
    HostElapsedSeconds: () => number;
}

export = (context: HarnessContext) => {
    preparePlace();
    Sandbox.synthesise();
    const { cleanup } = manuallyIgniteFlamework();
    Server.ProgressEstimation.clock = () => context.HostElapsedSeconds();
    const report = Server.ProgressEstimation.estimate();
    cleanup();
    print(`@@progression-report@@${HttpService.JSONEncode(report)}`);
    print("@done");
};
