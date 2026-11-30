/**
 * layer-vector-tile-esri3d — Esri vector tile layer (VectorTileLayer) for ESRI 3D viewer.
 * Ported from SMK 1.0 viewer-esri3d/layer/layer-vector-tile-esri3d.js.
 *
 * Config: { type: 'vector-tile', itemId: '<ArcGIS Online portal item id>' }
 */

import { VectorTileLayer } from '../../layer/layer-types'
import { SMK } from '../../smk-ref'

const smkRef = SMK

class VectorTileEsri3dLayer extends VectorTileLayer {
    canAddToMap(): boolean {
        return ( this.config as any ).isOnMap !== false
    }
}

smkRef.TYPE.Layer[ 'vector-tile' ][ 'esri3d' ] = VectorTileEsri3dLayer

;( VectorTileEsri3dLayer as any ).create = function ( layers: any[], _zIndex: number ) {
    const E = smkRef.TYPE.Esri3d

    if ( layers.length !== 1 ) throw new Error( 'only 1 config allowed' )

    return new E.layers.VectorTileLayer( { portalItem: { id: layers[ 0 ].config.itemId } } )
}

export default VectorTileEsri3dLayer
