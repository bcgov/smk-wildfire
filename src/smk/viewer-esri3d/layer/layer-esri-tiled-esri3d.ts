/**
 * layer-esri-tiled-esri3d — Esri cached map service (TileLayer) for ESRI 3D viewer.
 * Ported from SMK 1.0 viewer-esri3d/layer/layer-tile-esri3d.js.
 *
 * Config: { type: 'esri-tiled', url: '<MapServer url>' }
 */

import { EsriTiledLayer } from '../../layer/layer-types'
import { SMK } from '../../smk-ref'

const smkRef = SMK

class EsriTiledEsri3dLayer extends EsriTiledLayer {
    canAddToMap(): boolean {
        return ( this.config as any ).isOnMap !== false
    }
}

smkRef.TYPE.Layer[ 'esri-tiled' ][ 'esri3d' ] = EsriTiledEsri3dLayer

;( EsriTiledEsri3dLayer as any ).create = function ( layers: any[], _zIndex: number ) {
    const E = smkRef.TYPE.Esri3d

    if ( layers.length !== 1 ) throw new Error( 'only 1 config allowed' )

    return new E.layers.TileLayer( { url: layers[ 0 ].config.url } )
}

export default EsriTiledEsri3dLayer
