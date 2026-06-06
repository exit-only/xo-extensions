import { ExtensionContext, Handle, AudioTrack, AudioClip } from "@ableton-extensions/sdk";
import { ClipSegment, createClipFromSegment } from "../shared.js";

export const sortClipsByLength = (context: ExtensionContext<"1.0.0">) => {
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

