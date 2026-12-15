const St        = imports.gi.St;
const PopupMenu = imports.ui.popupMenu;

const NK        = require('./nk');
const _         = require('./__init__')._;

// ------------------------------------------------------------------------------------------------------

/*
 * The search field at the top of the menu. Emits 'text-changed' (text).
 */
class GPasteSearchItem extends PopupMenu.PopupBaseMenuItem {
    _init() {
        super._init({ reactive: false });
        this.actor.remove_style_pseudo_class('insensitive');
        for (const cls of ['nk-item', 'nk-host', 'gp-search-item']) this.actor.add_style_class_name(cls);

        this.entry = new St.Entry({
            name:        'GPasteSearchEntry',
            style_class: 'gp-search',
            hint_text:   _("Type to search..."),
            track_hover: true,
            can_focus:   true,
            x_expand:    true
        });
        this.entry.set_primary_icon(NK.icon('xsi-edit-find', 16, 'gp-search-icon'));
        this.addActor(this.entry, { expand: true, span: -1 });

        this._clear = NK.icon('xsi-edit-clear', 16, 'gp-search-icon');
        this.entry.connect('secondary-icon-clicked', () => this.reset());
        this.entry.clutter_text.connect('text-changed', () => {
            const text = this.entry.get_text();
            this.entry.set_secondary_icon(text !== '' ? this._clear : null);
            this.emit('text-changed', text);
        });
    }

    /*
     * Reset search field
     */
    reset() {
        this.entry.set_text("");
    }

    /*
     * Get current input
     */
    getText() {
        return this.entry.get_text();
    }
}
