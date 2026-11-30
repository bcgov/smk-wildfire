/**
 * tool-mode-maplibre — 2D / 3D mode toggle for the MapLibre viewer.
 * Renders as a button in the actionbar by default.
 */

import Tool from '../../../tool'
import { widgetDefaults } from '../../../mixin/tool-widget/tool-widget'
import widgetModeRender from './widget-mode.html?vue'
import './widget-mode.css'
import { SMK } from '../../../smk-ref'
import { component } from '../../../vue'


const smkRef = SMK

component( 'mode-widget', {
    extends: smkRef.COMPONENT.ToolWidgetBase,
    render: widgetModeRender,
} )

const factory = Tool.define( 'ModeTool',
    function ( this: any ) {
        smkRef.TYPE.ToolWidget.call( this, 'mode-widget' )
        this.status = '2d'
        this.title  = 'Switch to 3D'
    },
    function ( this: any, smk: any ) {
        const self = this

        // Only meaningful for the maplibre viewer.  Disable for others so the
        // button doesn't show up where it has no effect.
        if ( typeof smk.$viewer.toggleMode !== 'function' ) {
            self.enabled    = false
            self.visible    = false
            self.showWidget = false
            return
        }

        self.enabled = true
        self.visible = true

        function syncIcon() {
            const mode = smk.$viewer.getMode?.() || '2d'
            if ( mode === '3d' ) {
                self.title  = 'Switch to 2D'
                self.status = '3d'
            } else {
                self.title  = 'Switch to 3D'
                self.status = '2d'
            }
        }

        syncIcon()

        smk.on( this.id, {
            trigger() {
                smk.$viewer.toggleMode()
                syncIcon()
            },
        } )
    }
)

// A Config turns it on with { type: 'mode', enabled: true }.
Tool.register( 'mode', factory, widgetDefaults( {
    position: 'actionbar', order: 9, icon: 'view_in_ar', title: 'Switch to 3D',
} ) )
export default factory
