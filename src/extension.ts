import {
    type ActivationContext,
    initialize
} from "@ableton-extensions/sdk"
import { splitAtWarp } from "./commands/audio_clip/splitAtWarp.js";
import { splitAtGrid } from "./commands/audio_clip/splitAtGrid.js";
import { sortClipsByLength } from "./commands/audio_track/sortClipsByLength.js";
import { renameClipsOnTrack } from "./commands/audio_track/renameClips.js";
import { trimClipsToGrid } from "./commands/audio_track/trimClipsToGrid.js";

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

    context.commands.registerCommand("xo.sortClipsByLength", sortClipsByLength(context))
    context.ui.registerContextMenuAction(
        "AudioTrack",
        "Sort Clips by Length",
        "xo.sortClipsByLength",
    ).catch(error => console.error(error))

    context.commands.registerCommand("xo.renameClipsOnTrack", renameClipsOnTrack(context))
    context.ui.registerContextMenuAction(
        "AudioTrack",
        "Rename Clips on Track",
        "xo.renameClipsOnTrack",
    ).catch(error => console.error(error))

    context.commands.registerCommand("xo.trimClipsToGrid", trimClipsToGrid(context))
    context.ui.registerContextMenuAction(
        "AudioTrack",
        "Trim Clips to Grid",
        "xo.trimClipsToGrid",
    ).catch(error => console.error(error))
}
