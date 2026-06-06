import {
    AudioClip,
    AudioTrack,
    ClipLoopSettings,
    GridQuantization,
} from "@ableton-extensions/sdk"

export type ClipSegment = {
    startBeatTime: number
    endBeatTime: number
}

export const MIN_LOOP_BEATS = 0.25
// Small nudge to avoid boundary failures like (loopEnd - loopStart) being computed as 0.249999999999.
export const LOOP_SAFETY_EPS = 1e-9

export const DEBUG_WARP_SPLIT = process.env.XO_DEBUG_WARP_SPLIT === "1"

export const debug = (...args: unknown[]) => {
    if (DEBUG_WARP_SPLIT) {
        console.log("[xo][debug]", ...args)
    }
}

export const normalizeBeatTime = (num: number, digits = 12) => Number(num.toFixed(digits))

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export const mergeTailSegmentsToMinLength = (segments: ClipSegment[], regionEnd: number) => {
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
export const createClipFromSegment = async (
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

export const splitAtSegments = async (clip:AudioClip<"1.0.0">, clipSegments: ClipSegment[]) => {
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

export const quantToNumber = (quant: GridQuantization, isTriplet: boolean = false) => {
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

