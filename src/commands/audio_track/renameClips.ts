import {AudioClip, AudioTrack, ExtensionContext, Handle} from "@ableton-extensions/sdk";

export const renameClipsOnTrack = (context: ExtensionContext<"1.0.0">) => {
    return async (handle: unknown) => {
        const track = context.getObjectFromHandle(handle as Handle, AudioTrack);
        const clips = track.arrangementClips.filter((clip): clip is AudioClip<"1.0.0"> => clip instanceof AudioClip);

        if (clips.length === 0) {
            return;
        }

        const trackName = track.name;
        const numClips = clips.length;
        const padding = Math.max(2, String(numClips).length);

        await context.withinTransaction(() => {
            const promises = clips.map((clip, index) => {
                clip.name = `${trackName}-${String(index + 1).padStart(padding, '0')}`;
                return Promise.resolve();
            });
            return Promise.all(promises);
        });
    };
};

