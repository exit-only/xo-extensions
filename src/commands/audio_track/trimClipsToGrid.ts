import { ExtensionContext, Handle, AudioTrack, AudioClip } from "@ableton-extensions/sdk";
import { createClipFromSegment, quantToNumber, ClipSegment } from "../shared.js";

export const trimClipsToGrid = (context: ExtensionContext<"1.0.0">) => {
    return async (handle: unknown) => {
        const track = context.getObjectFromHandle(handle as Handle, AudioTrack);
        const clips = track.arrangementClips.filter((clip): clip is AudioClip<"1.0.0"> => clip instanceof AudioClip);

        const gridQuant = context.application.song.gridQuantization;
        const gridTrip = context.application.song.gridIsTriplet;
        const gridMult = quantToNumber(gridQuant, gridTrip);

        if (gridMult === null) {
            console.log("Unsupported grid quantization for trimming.");
            return;
        }

        const modifications = clips
            .filter(clip => clip.duration > gridMult)
            .map(clip => {
                const newSegment: ClipSegment = {
                    startBeatTime: clip.startMarker,
                    endBeatTime: clip.startMarker + gridMult,
                };
                return {
                    clipToReplace: clip,
                    newSegment,
                    // Snapshot all required properties before the transaction
                    startTime: clip.startTime,
                    filePath: clip.filePath,
                    endMarker: clip.endMarker,
                };
            });

        if (modifications.length === 0) {
            return;
        }

        await context.withinTransaction(() => {
            const promises: Promise<any>[] = [];

            // Add all delete operations to the promise list
            for (const { clipToReplace } of modifications) {
                promises.push(track.deleteClip(clipToReplace));
            }

            // Add all create operations to the promise list
            for (const mod of modifications) {
                promises.push(
                    createClipFromSegment(
                        mod.startTime,
                        track,
                        mod.filePath,
                        mod.newSegment,
                        mod.endMarker,
                        gridMult
                    )
                );
            }

            // Return a single Promise.all for the transaction
            return Promise.all(promises);
        });
    };
};

