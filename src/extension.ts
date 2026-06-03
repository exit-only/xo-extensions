import {
    initialize,
    type ActivationContext,
    Handle,
    AudioClip,
    WarpMarker,
    AudioTrack, ClipLoopSettings
} from "@ableton-extensions/sdk"

type WarpPair = {
    start: WarpMarker
    end: WarpMarker
}

export function activate(activation: ActivationContext) {
    const context = initialize(activation, "1.0.0")

    const {tempo} = context.application.song

    context.commands.registerCommand("xo.splitAtWarp", async (handle) => {
        // Turn the ID into a Track object
        const clip = context.getObjectFromHandle(handle as Handle, AudioClip)
        const warpMarkers = clip.warpMarkers
        const warpPairs: WarpPair[] = []
        warpMarkers.forEach((marker, index) => {
            if (index + 1 < warpMarkers.length) {
                const pair = {
                    start: marker,
                    end: warpMarkers[index + 1]
                }
                warpPairs.push(pair)
            }
        })

        const track = clip.parent as AudioTrack<"1.0.0">
        const filePath = clip.filePath

        let startTime = clip.startTime
        await track.deleteClip(clip)
        const round = (num: number) => {
            const precision = 100;
            return Math.round(num * precision) / precision
        }
        for (const pair of warpPairs) {
            let startMarker = round(pair.start.beatTime)
            let loopLength = round(pair.end.beatTime) - startMarker
            // min loop length
            loopLength = loopLength <= 0.25 ? 0.25 : loopLength

            let endMarker = startMarker + loopLength
            let loopSettings: ClipLoopSettings = {
                startMarker,
                endMarker,
                loopStart: startMarker,
                loopEnd: endMarker,
                looping: false,
            }
            try {
                await track.createAudioClip({
                    filePath,
                    duration: loopLength,
                    startTime,
                    loopSettings,
                    isWarped: true
                })
                console.log(`Created clip for warp pair: ${startMarker}, ${pair.end.beatTime}, length: ${loopLength}`)
            } catch (error) {
                const backtrace = error instanceof Error ? error.stack : "No stack trace available"
                console.error(`Error creating clip for warp pair: ${startMarker}, ${pair.end.beatTime}, length: ${loopLength}`, error, backtrace)

            }

            const actualDuration = pair.end.beatTime - pair.start.beatTime
            startTime = startTime + actualDuration
        }
    })

    context.ui.registerContextMenuAction(
        "AudioClip",
        "Split at Warp Markers",
        "xo.splitAtWarp",
    )
}

