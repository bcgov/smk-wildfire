/**
 * MapLibre initializer for PanTool.
 *
 * With control on (the default), the tool shows a north arrow, as the esri3d
 * viewer's compass did: it turns with the map, and a click turns the map back
 * to north up, keeping its tilt. MapLibre rotates with a right or ctrl drag, so
 * the esri3d pan / rotate mode buttons are left out.
 */

import '../../../tool/pan/tool-pan'
import { SMK } from '../../../smk-ref'

const smkRef = SMK

smkRef.TYPE.PanTool.addInitializer( function ( this: any, smk: any ) {
    const map = smk.$viewer.map
    if ( !map?.dragPan ) return    // not a MapLibre viewer, so ignore

    const self = this

    map.dragPan.enable()
    map.keyboard.enable()

    if ( !this.control ) return

    this.navMode = null     // no pan / rotate mode buttons

    smk.on( this.id, {
        'trigger-compass': () => map.easeTo( { bearing: 0 } ),
    } )

    const turn = () => { self.compassStyle = compassStyle( map.getBearing() ) }
    map.on( 'rotate', turn )
    turn()
} )

/** The arrow points north: turned against the map's bearing. */
export function compassStyle( bearing: number ): { transform: string } {
    return { transform: 'rotateZ(' + ( -bearing || 0 ) + 'deg)' }
}
