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

const round = (num: number, precision = 100) => {
    return Math.round(num * precision) / precision
}
/**
 * Rounds `value` to a multiple of `step`.
 * mode:
 *  - "nearest": closest multiple
 *  - "down": toward -Infinity (floor)
 *  - "up": toward +Infinity (ceil)
 */
export function roundToMultiple(
    value: number,
    step: number,
    mode: "nearest" | "down" | "up" = "nearest"
): number {
    if (!Number.isFinite(value) || !Number.isFinite(step)) return NaN;
    if (step === 0) return value;

    const q =
        mode === "down" ? Math.floor(value / step) :
            mode === "up" ? Math.ceil(value / step) :
                Math.round(value / step);

    const result = q * step;

    // Helps with cases like roundToMultiple(0.3, 0.1) -> 0.30000000000000004
    return Number(result.toFixed(12));
}
const fixedNumber = (num:number, digits = 2) => Number(num.toFixed(digits));
const createClipFromSegment = async (startTime: number, track: AudioTrack<"1.0.0">, filePath: string, clipSegment: ClipSegment, maxDuration:number) => {
    let startMarker = round(clipSegment.startBeatTime)
    let endMarker = round(clipSegment.endBeatTime)
    let loopLength = round(endMarker - startMarker)

    if (endMarker > maxDuration) {
        endMarker = fixedNumber(maxDuration)
    }
    // min loop length
    loopLength = loopLength <= 0.25 ? 0.25 : loopLength

    let loopEnd = round(startMarker + loopLength)
    if (loopEnd > maxDuration) {
        loopEnd = fixedNumber(maxDuration)
    }

    let loopSettings: ClipLoopSettings = {
        startMarker,
        endMarker,
        loopEnd,
        loopStart: startMarker,
        looping: true,
    }
    console.log("creating clip", filePath, startTime, loopSettings, loopLength)
    const duration = clipSegment.endBeatTime - clipSegment.startBeatTime
    try {
        await track.createAudioClip({
            filePath,
            startTime,
            loopSettings,
            duration,
            isWarped: true
        })
    } catch(error) {
        console.log("Unable to create clip for segment", clipSegment, loopSettings, maxDuration, error)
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
        let currentBeatTime = clip.startMarker
        while (currentBeatTime < clip.duration) {
            const segment = {
                startBeatTime: currentBeatTime,
                endBeatTime: Math.min(currentBeatTime + gridMult, clip.duration)
            };
            clipSegments.push(segment)
            currentBeatTime = segment.endBeatTime
        }

        await splitAtSegments(clip, clipSegments)
    }

}