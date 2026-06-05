import {
    type ActivationContext,
    AudioClip,
    AudioTrack,
    ClipLoopSettings,
    ExtensionContext,
    GridQuantization,
    Handle,
    initialize
} from "@ableton-extensions/sdk"

type ClipSegment = {
    startBeatTime: number
    endBeatTime: number
}

// noinspection JSUnusedGlobalSymbols
export function activate(activation: ActivationContext) {
    const context = initialize(activation, "1.0.0")

    context.commands.registerCommand("xo.splitAtWarp", splitAtWarp(context))
    context.ui.registerContextMenuAction(
        "AudioClip",
        "Split at Warp Markers",
        "xo.splitAtWarp",
    ).catch(error => console.error(error))

    context.commands.registerCommand("xo.splitAtGrid", splitAtGrid(context))
    context.ui.registerContextMenuAction(
        "AudioClip",
        "Split at Grid",
        "xo.splitAtGrid",
    ).catch(error => console.error(error))

    function sortClipsByLength(context: ExtensionContext<"1.0.0">) {
        return async (handle: unknown) => {
            const track = context.getObjectFromHandle(handle as Handle, AudioTrack)
            const clips = track.arrangementClips.filter((clip): clip is AudioClip<"1.0.0"> => clip instanceof AudioClip)
            if (clips.length < 2) {
                return
            }

            const clipSnapshots = clips.map(clip => ({
                filePath: clip.filePath,
                duration: clip.duration,
                startMarker: clip.startMarker,
                endMarker: clip.endMarker,
                startTime: clip.startTime,
            }))

            const sorted = clipSnapshots.slice().sort((a, b) => a.duration - b.duration)
            const baseStartTime = Math.min(...clipSnapshots.map(clip => clip.startTime))

            for (const clip of clips) {
                await track.deleteClip(clip)
            }

            let startTime = baseStartTime
            for (const clip of sorted) {
                const segment: ClipSegment = {
                    startBeatTime: clip.startMarker,
                    endBeatTime: clip.endMarker,
                }
                startTime = await createClipFromSegment(
                    startTime,
                    track,
                    clip.filePath,
                    segment,
                    clip.endMarker,
                    clip.duration,
                )
            }
        }
    }

    context.commands.registerCommand("xo.sortClipsByLength", sortClipsByLength(context))
    context.ui.registerContextMenuAction(
        "AudioTrack",
        "Sort Clips by Length",
        "xo.sortClipsByLength",
    ).catch(error => console.error(error))
}

const MIN_LOOP_BEATS = 0.25
// Small nudge to avoid boundary failures like (loopEnd - loopStart) being computed as 0.249999999999.
const LOOP_SAFETY_EPS = 1e-9

const DEBUG_WARP_SPLIT = process.env.XO_DEBUG_WARP_SPLIT === "1"

const debug = (...args: unknown[]) => {
    if (DEBUG_WARP_SPLIT) {
        console.log("[xo][debug]", ...args)
    }
}

const normalizeBeatTime = (num: number, digits = 12) => Number(num.toFixed(digits))

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

const mergeTailSegmentsToMinLength = (segments: ClipSegment[], regionEnd: number) => {
    // Ensure no segment starts too close to the end such that we can't create a >= 0.25 loop.
    // Any segment with startBeatTime > regionEnd - 0.25 cannot have loopEnd >= start + 0.25
    // without exceeding regionEnd, so merge those segments into the previous one.
    const lastAllowedStart = regionEnd - MIN_LOOP_BEATS
    while (segments.length >= 2) {
        const last = segments[segments.length - 1]
        if (last.startBeatTime <= lastAllowedStart + 1e-9) {
            break
        }
        const prev = segments[segments.length - 2]
        debug("Merging tail segment into previous (too close to end to satisfy min loop)", {
            regionEnd,
            lastAllowedStart,
            prev,
            last,
        })
        prev.endBeatTime = last.endBeatTime
        segments.pop()
    }
}
const createClipFromSegment = async (
    startTime: number,
    track: AudioTrack<"1.0.0">,
    filePath: string,
    clipSegment: ClipSegment,
    maxDuration: number,
    durationOverride?: number,
) => {
    // Clamp segment bounds so we never generate markers beyond the original clip's available beat range.
    const segmentStart = clamp(clipSegment.startBeatTime, 0, maxDuration)
    const segmentEnd = clamp(clipSegment.endBeatTime, segmentStart, maxDuration)

    const duration = normalizeBeatTime(durationOverride ?? (segmentEnd - segmentStart))
    if (duration <= 0) {
        debug("Skipping zero/negative duration segment", { clipSegment, segmentStart, segmentEnd, duration })
        return startTime
    }

    // Normalize inputs to reduce floating point edge cases when the SDK validates constraints.
    const startMarker = normalizeBeatTime(segmentStart)
    const desiredEndMarker = normalizeBeatTime(segmentEnd)

    // IMPORTANT: We must set startMarker for every segment, including
    // segments shorter than 0.25 beats. Otherwise the created clip defaults to startMarker=0 and
    // will play from the wrong part of the file.
    //
    // The SDK enforces a minimum loop length of 0.25 beats. To satisfy that while still producing
    // a short arrangement-duration clip, we extend the loop/end markers up to at least 0.25 beats.
    // The arrangement clip duration is still controlled by `duration`.
    const loopStart = startMarker
    const loopEndCandidate = normalizeBeatTime(
        Math.min(maxDuration, loopStart + MIN_LOOP_BEATS + LOOP_SAFETY_EPS),
    )

    if (loopEndCandidate - loopStart < MIN_LOOP_BEATS - 1e-9) {
        // This can only happen extremely close to the region end. The caller should have merged
        // the tail segment(s), but guard anyway.
        debug("Unable to satisfy min loop length for segment; skipping", {
            clipSegment,
            startMarker,
            desiredEndMarker,
            loopStart,
            loopEndCandidate,
            maxDuration,
        })
        return startTime
    }

    const loopEnd = Math.max(desiredEndMarker, loopEndCandidate)
    const endMarker = normalizeBeatTime(Math.max(desiredEndMarker, loopEnd))

    const loopSettings: ClipLoopSettings = {
        startMarker,
        endMarker,
        loopStart,
        loopEnd,
        looping: true,
    }

    debug("createAudioClip input", {
        filePath,
        startTime,
        clipSegment,
        segmentStart,
        segmentEnd,
        duration,
        startMarker,
        endMarker,
        loopSettings,
        loopLen: normalizeBeatTime(loopSettings.loopEnd - loopSettings.loopStart),
        maxDuration,
    })
    try {
        await track.createAudioClip({
            filePath,
            startTime,
            loopSettings,
            duration,
            isWarped: true,
        })
    } catch (error) {
        console.log("Unable to create clip for segment", {
            clipSegment,
            loopSettings,
            maxDuration,
            error,
        })
    }


    return startTime + duration
}

const splitAtSegments = async (clip:AudioClip<"1.0.0">, clipSegments: ClipSegment[]) => {
    const track = clip.parent as AudioTrack<"1.0.0">
    const filePath = clip.filePath

    let startTime = clip.startTime
    // Clip loop settings are expressed in beat positions within the clip.
    // Use endMarker as the clamping maximum for marker positions.
    let maxDuration = clip.endMarker
    debug("splitAtSegments", {
        clip: {
            filePath: clip.filePath,
            startTime: clip.startTime,
            duration: clip.duration,
            startMarker: clip.startMarker,
            endMarker: clip.endMarker,
            loopStart: clip.loopStart,
            loopEnd: clip.loopEnd,
            warping: clip.warping,
            warpMode: clip.warpMode,
        },
        segments: clipSegments.length,
        first: clipSegments[0],
        last: clipSegments[clipSegments.length - 1],
    })
    await track.deleteClip(clip)
    for (const pair of clipSegments) {
        try {
            startTime = await createClipFromSegment(startTime, track, filePath, pair, maxDuration)
        } catch (error) {
            console.error(error)
        }
    }
}

const splitAtWarp = (context: ExtensionContext<"1.0.0">) => {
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

const quantToNumber = (quant: GridQuantization, isTriplet: boolean = false) => {
    if (quant === GridQuantization.NoGrid) {
        return null
    }
    if (isTriplet) {
        switch (quant) {
            // 16ths are the lowest supported value right now due to lower limit of clip length
            // case GridQuantization.ThirtySecond:
            //     return 1 / 12
            case GridQuantization.Sixteenth:
                return 1 / 6
            case GridQuantization.Eighth:
                return 1 / 3
            case GridQuantization.Quarter:
                return 1
            case GridQuantization.Half:
                return 2
            default:
                return null
        }
    } else {
        switch (quant) {
            // case GridQuantization.ThirtySecond:
            //     return 1 / 8
            case GridQuantization.Sixteenth:
                return 1 / 4
            case GridQuantization.Eighth:
                return 1 / 2
            case GridQuantization.Quarter:
                return 1
            case GridQuantization.Half:
                return 2
            default:
                return null
        }
    }
}

const splitAtGrid = (context: ExtensionContext<"1.0.0">) => {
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
