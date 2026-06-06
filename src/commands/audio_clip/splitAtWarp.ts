import { ExtensionContext, Handle, AudioClip } from "@ableton-extensions/sdk";
import {
    ClipSegment,
    debug,
    mergeTailSegmentsToMinLength,
    normalizeBeatTime,
    splitAtSegments
} from "../shared.js";

export const splitAtWarp = (context: ExtensionContext<"1.0.0">) => {
    return async (handle: unknown) => {
        const clip = context.getObjectFromHandle(handle as Handle, AudioClip)
        const warpMarkers = clip.warpMarkers
        const clipSegments: ClipSegment[] = []

        debug("splitAtWarp invoked", {
            filePath: clip.filePath,
            startTime: clip.startTime,
            duration: clip.duration,
            startMarker: clip.startMarker,
            endMarker: clip.endMarker,
            loopStart: clip.loopStart,
            loopEnd: clip.loopEnd,
            warping: clip.warping,
            warpMode: clip.warpMode,
            warpMarkers: warpMarkers.length,
        })
        if (warpMarkers.length > 0) {
            debug(
                "warp marker preview",
                warpMarkers.slice(0, 5).map(m => ({ beatTime: m.beatTime, sampleTime: m.sampleTime })),
                warpMarkers.length > 5 ? "..." : "(all)",
                warpMarkers.length > 5
                    ? warpMarkers.slice(-5).map(m => ({ beatTime: m.beatTime, sampleTime: m.sampleTime }))
                    : undefined,
            )
        }

        const regionStart = clip.startMarker
        const regionEnd = clip.endMarker

        // Filter/normalize markers to the clip's current region to avoid out-of-range markers
        // (e.g. beatTime > endMarker) and ensure we include boundaries.
        const regionMarkers = warpMarkers
            .map(m => ({ beatTime: m.beatTime, sampleTime: m.sampleTime }))
            .filter(m => m.beatTime >= regionStart - 1e-9 && m.beatTime <= regionEnd + 1e-9)
            .sort((a, b) => a.beatTime - b.beatTime)

        // Ensure explicit boundary markers.
        if (regionMarkers.length === 0 || Math.abs(regionMarkers[0].beatTime - regionStart) > 1e-9) {
            regionMarkers.unshift({ beatTime: regionStart, sampleTime: regionMarkers[0]?.sampleTime ?? 0 })
        }
        const lastBeat = regionMarkers[regionMarkers.length - 1].beatTime
        if (Math.abs(lastBeat - regionEnd) > 1e-9) {
            regionMarkers.push({ beatTime: regionEnd, sampleTime: regionMarkers[regionMarkers.length - 1]?.sampleTime ?? 0 })
        }

        debug("splitAtWarp region", {
            regionStart,
            regionEnd,
            regionMarkerCount: regionMarkers.length,
            first: regionMarkers[0],
            last: regionMarkers[regionMarkers.length - 1],
        })

        for (let index = 0; index + 1 < regionMarkers.length; index += 1) {
            const a = regionMarkers[index]
            const b = regionMarkers[index + 1]
            // Guard against duplicates / non-monotonic markers.
            if (b.beatTime <= a.beatTime + 1e-12) {
                debug("Skipping non-increasing warp marker pair", { a, b, index })
                continue
            }
            clipSegments.push({
                startBeatTime: a.beatTime,
                endBeatTime: b.beatTime,
            })
        }

        // Ensure we can satisfy the SDK's min loop length constraint near the region end.
        mergeTailSegmentsToMinLength(clipSegments, regionEnd)

        // Basic validation logging to catch non-monotonic markers or markers that appear offset.
        for (let i = 0; i < Math.min(clipSegments.length, 10); i += 1) {
            const s = clipSegments[i]
            debug("segment", i, {
                startBeatTime: s.startBeatTime,
                endBeatTime: s.endBeatTime,
                len: normalizeBeatTime(s.endBeatTime - s.startBeatTime),
                startMinusClipStartMarker: normalizeBeatTime(s.startBeatTime - clip.startMarker),
            })
        }
        if (clipSegments.length > 0) {
            const last = clipSegments[clipSegments.length - 1]
            debug("last segment", {
                startBeatTime: last.startBeatTime,
                endBeatTime: last.endBeatTime,
                len: normalizeBeatTime(last.endBeatTime - last.startBeatTime),
                endMinusClipDuration: normalizeBeatTime(last.endBeatTime - clip.duration),
            })
        }

        await splitAtSegments(clip, clipSegments)
    }
}


