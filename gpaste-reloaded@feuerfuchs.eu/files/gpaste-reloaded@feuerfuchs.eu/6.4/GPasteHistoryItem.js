const St        = imports.gi.St;
const Gio       = imports.gi.Gio;
const GLib      = imports.gi.GLib;
const Pango     = imports.gi.Pango;
const Clutter   = imports.gi.Clutter;
const PopupMenu = imports.ui.popupMenu;

const NK        = require('./nk');
const _         = require('./__init__')._;

// GPaste.ItemKind values (TEXT = 1, URIS = 2, IMAGE = 3, PASSWORD = 4)
const KIND_URIS     = 2;
const KIND_IMAGE    = 3;
const KIND_PASSWORD = 4;

// Width of the text column (see .gp-row-box); actors not laid out yet cannot be asked
const TEXT_WIDTH = 222;

// Longest text that can be pinned (pinned texts are kept in the applet's settings file)
const MAX_PIN_LENGTH = 65536;

// ------------------------------------------------------------------------------------------------------

/*
 * One row of the menu: a history item or a pinned text.
 *
 * Rows are kept in a pool and bound to new content with setEntry(), so refreshing the menu does
 * not rebuild any actor.
 */
class GPasteHistoryItem extends PopupMenu.PopupBaseMenuItem {
    _init(applet, pinnedRow) {
        super._init({ style_class: 'popup-menu-item' });
        for (const cls of ['nk-item', 'nk-row', 'gp-row']) this.actor.add_style_class_name(cls);

        this._applet    = applet;
        this._pinnedRow = !!pinnedRow;
        this._entry     = null;
        this._uuid      = null;

        //
        // What kind of thing it is (or the picture itself), its text, and one quiet line about it

        this._content = new St.BoxLayout({ style_class: 'nk-row-box gp-row-box', x_expand: true });

        this._icon  = NK.icon('xsi-text-x-generic', 18, 'nk-row-icon gp-kind');
        this._thumb = new St.Icon({ style_class: 'gp-thumb', visible: false, y_align: Clutter.ActorAlign.CENTER });
        this._content.add_child(this._icon);
        this._content.add_child(this._thumb);

        const text = new St.BoxLayout({ vertical: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER });
        this.label = NK.label('', 'nk-row-title gp-text');
        this.label.clutter_text.line_wrap      = true;
        this.label.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        this.about = NK.label('', 'nk-sub');
        text.add_child(this.label);
        text.add_child(this.about);
        this._content.add_child(text);
        this.actor.label_actor = this.label;

        this._tick = NK.icon('object-select-symbolic', 16, 'nk-tick');

        //
        // Pin and delete, visible while the row is pointed at or focused. They work without closing the menu.

        this._buttons  = new St.BoxLayout({ style_class: 'gp-buttons', y_align: Clutter.ActorAlign.CENTER });
        this.pinButton = NK.button({ icon: 'xsi-pin', tip: _("Pin"), cls: 'nk-quiet gp-button', onClick: () => this.togglePin() });
        this._buttons.add_child(this.pinButton);
        this.deleteButton = NK.button({ icon: 'xsi-edit-delete', tip: _("Delete") + " (Del)", cls: 'nk-quiet gp-button', onClick: () => this.remove() });
        if (!this._pinnedRow) {
            this._buttons.add_child(this.deleteButton);
        }
        this._content.add_child(this._buttons);
        this._content.add_child(this._tick);
        this.addActor(this._content, { expand: true, span: -1 });

        for (const actor of [this.actor, this.pinButton, this.deleteButton]) {
            actor.connect('notify::hover', () => this._showButtons());
            actor.connect('key-focus-in',  () => this._showButtons());
            actor.connect('key-focus-out', () => this._showButtons());
        }

        // Follow the keyboard focus (a row under the pointer is already in view)
        this.actor.connect('key-focus-in', () => {
            if (!this.actor.hover) {
                this._applet.scrollToItem(this);
            }
        });
    }

    /*
     * Show the given entry ({ uuid, value }) or hide the row (entry == null).
     * "words" are the lower-case search words to highlight.
     */
    setEntry(entry, words, isCurrent) {
        this._entry = entry;
        this._uuid  = entry ? entry.uuid : null;

        // A row may come back from the delete animation
        if (this._collapsed) {
            this._collapsed = false;
            this.actor.remove_all_transitions();
            this.actor.set_height(-1);
            this.actor.opacity = 255;
        }

        if (!entry) {
            this.actor.hide();
            return;
        }

        const info = this._applet.getItemInfo(entry);
        const isImage = info && info.kind == KIND_IMAGE;
        const canPin  = !(info && (info.kind == KIND_IMAGE || info.kind == KIND_PASSWORD)) &&
                        entry.value.length <= MAX_PIN_LENGTH;

        const what = describe(entry.value, info ? info.kind : 0, this._applet.textLength);
        this._icon.icon_name = what.icon;
        this.label.clutter_text.set_markup(highlight(what.title, words));
        NK.show(this.about, [isCurrent ? _("In the clipboard") : '', what.about].filter(Boolean).join(' · '));

        // Image preview
        if (isImage && info.path && this._applet.showImagePreviews) {
            this._thumb.gicon     = new Gio.FileIcon({ file: Gio.File.new_for_path(info.path) });
            this._thumb.icon_size = this._applet.imagePreviewSize;
            this._thumb.show();
            this._icon.hide();
        } else {
            this._thumb.hide();
            this._icon.show();
        }

        // Pin state
        const pinned = this._pinnedRow || this._applet.isPinned(entry.value);
        this.pinButton.visible = canPin && this._applet.showPinned;
        this.pinButton.icon.icon_name = pinned ? 'xsi-unpin' : 'xsi-pin';
        this.pinButton.tip.set_text((pinned ? _("Unpin") : _("Pin")) + " (Ctrl+P)");
        this.pinButton.accessible_name = pinned ? _("Unpin") : _("Pin");
        this._pinned = pinned;
        this._showButtons();

        this._tick.visible = isCurrent;
        this.actor.change_style_pseudo_class('selected', isCurrent);
        this._fitText(what.title);

        this.actor.show();
    }

    /*
     * Two lines for a text that does not fit in one (a label that can end in "..." asks for one line only)
     */
    _fitText(text) {
        this.label.set_height(-1);
        if (!this.label.get_stage()) {
            return;
        }
        const layout = this.label.create_pango_layout(text);
        layout.set_font_description(this.label.get_theme_node().get_font());
        const [width, height] = layout.get_pixel_size();
        if (width > TEXT_WIDTH) {
            this.label.set_height(2 * height + 2);
            this.label.clutter_text.queue_relayout(); // it keeps the one-line layout otherwise
        }
    }

    /*
     * The buttons show up on the row in use; a pinned text in the history always shows its pin
     */
    _showButtons() {
        const focus = global.stage.get_key_focus();
        const used  = this.actor.hover || [this.actor, this.pinButton, this.deleteButton].some(a => a.hover || a == focus);
        this.pinButton.opacity    = used || (this._pinned && !this._pinnedRow) ? 255 : 0;
        this.deleteButton.opacity = used ? 255 : 0;
    }

    get entry() {
        return this._entry;
    }

    /*
     * Pin or unpin this row's text
     */
    togglePin() {
        if (!this._entry || !this.pinButton.visible) {
            return;
        }
        this._applet.togglePin(this._entry.value);
    }

    /*
     * Remove history item (pinned rows are unpinned instead)
     */
    remove() {
        if (!this._entry) {
            return;
        }
        if (this._pinnedRow) {
            this.togglePin();
            return;
        }

        const uuid = this._uuid;
        this._collapsed = true;
        this._applet.collapse(this.actor, () => {
            this._applet.deleteLater([uuid], _("Item deleted"));
        });
    }

    //
    // Overrides
    // ---------------------------------------------------------------------------------

    _onKeyPressEvent(actor, event) {
        const symbol = event.get_key_symbol();
        const state  = event.get_state();
        const ctrl   = (state & Clutter.ModifierType.CONTROL_MASK) != 0;

        if (symbol == Clutter.KEY_space || symbol == Clutter.KEY_Return || symbol == Clutter.KEY_KP_Enter) {
            this.activate(event);
            return true;
        } else if (symbol == Clutter.KEY_Delete || symbol == Clutter.KEY_BackSpace) {
            this.remove();
            return true;
        } else if (ctrl && (symbol == Clutter.KEY_p || symbol == Clutter.KEY_P)) {
            this.togglePin();
            return true;
        }

        return this._applet.onRowKeyPress(this, event);
    }

    /*
     * Select history item
     */
    activate(event) {
        if (!this._entry) {
            return;
        }
        this._applet.activateEntry(this._entry, this._pinnedRow);
    }
}

//
// Helpers
// ------------------------------------------------------------------------------------------------------

/*
 * Text shown in a row: whitespace runs folded, cut to GPaste's element size
 */
function oneLine(value, maxLength) {
    const text = value.replace(/\s+/g, ' ').trim();
    return maxLength > 0 && text.length > maxLength ? text.substring(0, maxLength).trimEnd() + '…' : text;
}

/*
 * Icon, text and a few words about an item. Short plain texts speak for themselves.
 * GPaste gives pictures, files and passwords as "[Image, 640 x 400 (12/06/26 17:51:52)]",
 * "[Files] /a/b.pdf" and "[Password] name".
 */
function describe(value, kind, maxLength) {
    const inner = value.replace(/^\[[^\]]*\]\s*/, '');
    if (kind == KIND_IMAGE) {
        const m = /^\[[^,\]]*,\s*(\d+)\s*x\s*(\d+)\s*(?:\((.*)\))?\]$/.exec(value);
        return { icon: 'xsi-image-x-generic', title: _("Image"),
                 about: m ? m[1] + " × " + m[2] + (m[3] ? " · " + m[3] : '') : '' };
    }
    if (kind == KIND_PASSWORD) {
        return { icon: 'xsi-dialog-password', title: inner || _("Password"), about: inner ? _("Password") : '' };
    }
    if (kind == KIND_URIS) {
        const files = inner.split(/\n|\s+(?=(?:file:\/)?\/)/).map(f => f.trim()).filter(Boolean);
        const names = files.map(f => f.replace(/\/+$/, '').split('/').pop());
        return { icon: 'xsi-folder-documents', title: oneLine(names.join(', '), maxLength),
                 about: files.length == 1 ? _("File") : _("%d files").format(files.length) };
    }
    if (/^\s*(https?|ftp):\/\/\S+\s*$/i.test(value)) {
        return { icon: 'xsi-web-browser', title: oneLine(value, maxLength), about: _("Link") };
    }
    const text  = value.trim();
    const lines = text.split('\n').length;
    const about = [];
    if (text == '') {
        about.push(_("Only spaces or line breaks"));
    } else {
        if (lines > 1) about.push(_("%d lines").format(lines));
        if (text.length > 100) about.push(_("%s characters").format(text.length.toLocaleString()));
    }
    return { icon: 'xsi-text-x-generic', title: oneLine(value, maxLength), about: about.join(' · ') };
}

/*
 * Pango markup for the text, with every occurrence of the search words underlined in bold
 */
function highlight(text, words) {
    if (!words || words.length == 0) {
        return GLib.markup_escape_text(text, -1);
    }

    // Mark the matched characters
    const lower = text.toLowerCase();
    const marks = new Uint8Array(text.length);
    for (const word of words) {
        let from = 0, at;
        while (word.length > 0 && (at = lower.indexOf(word, from)) != -1) {
            marks.fill(1, at, at + word.length);
            from = at + word.length;
        }
    }

    let markup = '', start = 0;
    for (let i = 1; i <= text.length; ++i) {
        if (i == text.length || marks[i] != marks[start]) {
            const part = GLib.markup_escape_text(text.substring(start, i), -1);
            markup += marks[start] ? '<u><b>' + part + '</b></u>' : part;
            start = i;
        }
    }
    return markup;
}
