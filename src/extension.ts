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
}

const MIN_LOOP_BEATS = 0.25
// Small nudge to avoid boundary failures like (loopEnd - loopStart) being computed as 0.249999999999.
const LOOP_SAFETY_EPS = 1e-9

const normalizeBeatTime = (num: number, digits = 12) => Number(num.toFixed(digits))

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const createClipFromSegment = async (
    startTime: number,
    track: AudioTrack<"1.0.0">,
    filePath: string,
    clipSegment: ClipSegment,
    maxDuration: number,
) => {
    // Clamp segment bounds so we never generate markers beyond the original clip's available beat range.
    const segmentStart = clamp(clipSegment.startBeatTime, 0, maxDuration)
    const segmentEnd = clamp(clipSegment.endBeatTime, segmentStart, maxDuration)

    const duration = normalizeBeatTime(segmentEnd - segmentStart)
    if (duration <= 0) {
        return startTime
    }

    // Normalize inputs to reduce floating point edge cases when the SDK validates constraints.
    const startMarker = normalizeBeatTime(segmentStart)
    let endMarker = normalizeBeatTime(segmentEnd)

    // Only include loop settings when we can satisfy the SDK's minimum loop-length constraint.
    // (If provided and invalid, createAudioClip fails; if omitted, clips can still be created.)
    let loopSettings: ClipLoopSettings | undefined
    if (duration >= MIN_LOOP_BEATS - 1e-6) {
        const loopStart = startMarker
        const loopEndCandidate = normalizeBeatTime(
            Math.min(maxDuration, loopStart + Math.max(duration, MIN_LOOP_BEATS) + LOOP_SAFETY_EPS),
        )

        if (loopEndCandidate - loopStart >= MIN_LOOP_BEATS) {
            // Keep endMarker consistent with loopEnd (and never decreasing).
            endMarker = normalizeBeatTime(Math.max(endMarker, loopEndCandidate))
            loopSettings = {
                startMarker,
                endMarker,
                loopEnd: loopEndCandidate,
                loopStart,
                looping: true,
            }
        }
    }

    console.log(
        "creating clip",
        filePath,
        startTime,
        loopSettings ?? "(no loopSettings)",
        duration,
    )
    try {
        await track.createAudioClip({
            filePath,
            startTime,
            ...(loopSettings ? { loopSettings } : {}),
            duration,
            isWarped: true,
        })
    } catch (error) {
        console.log(
            "Unable to create clip for segment",
            clipSegment,
            loopSettings ?? "(no loopSettings)",
            maxDuration,
            error,
        )
    }


    return startTime + duration
}

const splitAtSegments = async (clip:AudioClip<"1.0.0">, clipSegments: ClipSegment[]) => {
    const track = clip.parent as AudioTrack<"1.0.0">
    const filePath = clip.filePath

    let startTime = clip.startTime
    let maxDuration = clip.duration;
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
        warpMarkers.forEach((marker, index) => {
            if (index + 1 < warpMarkers.length) {
                const pair = {
                    startBeatTime: marker.beatTime,
                    endBeatTime: warpMarkers[index + 1].beatTime
                }
                clipSegments.push(pair)
            }
        })

        await splitAtSegments(clip, clipSegments)
    }
}

const quantToNumber = (quant: GridQuantization, isTriplet: boolean = false) => {
    if (quant === GridQuantization.NoGrid) {
        return null
    }
    if (isTriplet) {
        switch (quant) {
            case GridQuantization.ThirtySecond:
                return 1 / 12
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
        const end = clip.duration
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

        // If the clip ends off-grid, the final segment can be shorter than the SDK's minimum loop length.
        // When we're splitting by a grid size that is itself >= the minimum, merge that tail into the
        // previous segment to avoid creating an undersized last clip.
        if (gridMult >= MIN_LOOP_BEATS - 1e-6 && clipSegments.length >= 2) {
            const last = clipSegments[clipSegments.length - 1]
            if (last.endBeatTime - last.startBeatTime < MIN_LOOP_BEATS - 1e-6) {
                clipSegments[clipSegments.length - 2].endBeatTime = last.endBeatTime
                clipSegments.pop()
            }
        }

        await splitAtSegments(clip, clipSegments)
    }

}