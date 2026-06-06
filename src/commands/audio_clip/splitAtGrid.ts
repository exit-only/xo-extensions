import { ExtensionContext, Handle, AudioClip } from "@ableton-extensions/sdk";
import {
    ClipSegment,
    mergeTailSegmentsToMinLength,
    normalizeBeatTime,
    quantToNumber,
    splitAtSegments
} from "../shared.js";

export const splitAtGrid = (context: ExtensionContext<"1.0.0">) => {
    return async (handle: unknown) => {
        const clip = context.getObjectFromHandle(handle as Handle, AudioClip)
        const gridQuant = context.application.song.gridQuantization
        const gridTrip = context.application.song.gridIsTriplet
        const gridMult = quantToNumber(gridQuant, gridTrip)
        if (gridMult === null) {
            console.log("Unsupported grid")
            return
        }
        const clipSegments: ClipSegment[] = []

        // Avoid cumulative floating point drift by computing positions from an integer step index.
        const start = clip.startMarker
        const end = clip.endMarker
        let i = 0
        while (true) {
            const segmentStart = normalizeBeatTime(start + i * gridMult)
            if (segmentStart >= end - 1e-9) {
                break
            }
            const segmentEnd = normalizeBeatTime(Math.min(start + (i + 1) * gridMult, end))
            clipSegments.push({
                startBeatTime: segmentStart,
                endBeatTime: segmentEnd,
            })
            i += 1
        }

        // Ensure we can satisfy the SDK's min loop length constraint near the region end.
        mergeTailSegmentsToMinLength(clipSegments, end)

        await splitAtSegments(clip, clipSegments)
    }
}

