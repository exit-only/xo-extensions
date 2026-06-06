import {
    type ActivationContext,
    initialize
} from "@ableton-extensions/sdk"
import { splitAtWarp } from "./commands/audio_clip/splitAtWarp.js";
import { splitAtGrid } from "./commands/audio_clip/splitAtGrid.js";
import { sortClipsByLength } from "./commands/audio_track/sortClipsByLength.js";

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
}

