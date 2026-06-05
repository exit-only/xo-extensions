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

type AudioClipCreateArgs = {
    filePath: string
    startTime: number
    loopSettings: ClipLoopSettings
    duration: number
    isWarped: boolean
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

            // Snapshot all clip data synchronously before any mutations.
            const clipSnapshots = clips.map(clip => ({
                filePath: clip.filePath,
                duration: clip.duration,
                startMarker: clip.startMarker,
                endMarker: clip.endMarker,
                startTime: clip.startTime,
            }))

            const sorted = clipSnapshots.slice().sort((a, b) => a.duration - b.duration)
            const baseStartTime = Math.min(...clipSnapshots.map(c => c.startTime))

            // Pre-compute all create args synchronously so the transaction callback stays sync.
            const allCreateArgs: AudioClipCreateArgs[] = []
            let t = baseStartTime
            for (const snap of sorted) {
                const segment: ClipSegment = { startBeatTime: snap.startMarker, endBeatTime: snap.endMarker }
                const result = buildClipCreateArgs(t, snap.filePath, segment, snap.endMarker, snap.duration)
                if (result) {
                    allCreateArgs.push(result.createArgs)
                    t = result.nextStartTime
                }
            }

            await context.withinTransaction(() =>
                Promise.all([
                    ...clips.map(clip => track.deleteClip(clip)),
                    ...allCreateArgs.map(args => track.createAudioClip(args)),
                ])
            )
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

// Synchronously computes the arguments needed to create an audio clip from a segment.
// Returns null if the segment should be skipped (zero/negative duration or unable to
// satisfy min loop length), otherwise returns the create args and the next startTime.
const buildClipCreateArgs = (
    startTime: number,
    filePath: string,
    clipSegment: ClipSegment,
    maxDuration: number,
    durationOverride?: number,
): { createArgs: AudioClipCreateArgs; nextStartTime: number } | null => {
    const segmentStart = clamp(clipSegment.startBeatTime, 0, maxDuration)
    const segmentEnd = clamp(clipSegment.endBeatTime, segmentStart, maxDuration)

    const duration = normalizeBeatTime(durationOverride ?? (segmentEnd - segmentStart))
    if (duration <= 0) {
        debug("Skipping zero/negative duration segment", { clipSegment, segmentStart, segmentEnd, duration })
        return null
    }

    const startMarker = normalizeBeatTime(segmentStart)
    const desiredEndMarker = normalizeBeatTime(segmentEnd)

    const loopStart = startMarker
    const loopEndCandidate = normalizeBeatTime(
        Math.min(maxDuration, loopStart + MIN_LOOP_BEATS + LOOP_SAFETY_EPS),
    )

    if (loopEndCandidate - loopStart < MIN_LOOP_BEATS - 1e-9) {
        debug("Unable to satisfy min loop length for segment; skipping", {
            clipSegment,
            startMarker,
            desiredEndMarker,
            loopStart,
            loopEndCandidate,
            maxDuration,
        })
        return null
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

    debug("buildClipCreateArgs", {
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

    return {
        createArgs: { filePath, startTime, loopSettings, duration, isWarped: true },
        nextStartTime: startTime + duration,
    }
}

const splitAtSegments = async (
    context: ExtensionContext<"1.0.0">,
    clip: AudioClip<"1.0.0">,
    clipSegments: ClipSegment[],
) => {
    const track = clip.parent as AudioTrack<"1.0.0">
    const filePath = clip.filePath
    const maxDuration = clip.endMarker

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

    // Pre-compute all create args synchronously so the transaction callback can stay sync.
    const allCreateArgs: AudioClipCreateArgs[] = []
    let startTime = clip.startTime
    for (const segment of clipSegments) {
        const result = buildClipCreateArgs(startTime, filePath, segment, maxDuration)
        if (result) {
            allCreateArgs.push(result.createArgs)
            startTime = result.nextStartTime
        }
    }

    await context.withinTransaction(() =>
        Promise.all([
            track.deleteClip(clip),
            ...allCreateArgs.map(args => track.createAudioClip(args)),
        ])
    )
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

        const regionMarkers = warpMarkers
            .map(m => ({ beatTime: m.beatTime, sampleTime: m.sampleTime }))
            .filter(m => m.beatTime >= regionStart - 1e-9 && m.beatTime <= regionEnd + 1e-9)
            .sort((a, b) => a.beatTime - b.beatTime)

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
            if (b.beatTime <= a.beatTime + 1e-12) {
                debug("Skipping non-increasing warp marker pair", { a, b, index })
                continue
            }
            clipSegments.push({
                startBeatTime: a.beatTime,
                endBeatTime: b.beatTime,
            })
        }

        mergeTailSegmentsToMinLength(clipSegments, regionEnd)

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

        await splitAtSegments(context, clip, clipSegments)
    }
}

const quantToNumber = (quant: GridQuantization, isTriplet: boolean = false) => {
    if (quant === GridQuantization.NoGrid) {
        return null
    }
    if (isTriplet) {
        switch (quant) {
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

        mergeTailSegmentsToMinLength(clipSegments, end)

        await splitAtSegments(context, clip, clipSegments)
    }

}
