/**
 * layer-vector-maplibre — MapLibre vector (GeoJSON) layer adapter.
 *
 * Loads GeoJSON from `dataUrl` (or the inline `data:` URL produced by the
 * `isInternal` flow) and renders it as MapLibre fill / line / circle layers
 * off a single GeoJSON source.
 *
 * Supports dynamic data updates via `loadLayer` / `clearLayer` hooks attached
 * to the `Layer` instance — used by `tool-internal-layers` to drive feature
 * highlights, search results, drawn markup, etc.
 *
 * Style key compatibility: accepts both Leaflet-flavoured names
 * (`color`, `weight`, `opacity`, `fillColor`, `fillOpacity`, `radius`) and
 * the SMK-internal "style" config names (`strokeColor`, `strokeWidth`,
 * `strokeOpacity`).
 */

import { VectorLayer } from '../../layer/layer-types'
import { Layer }       from '../../layer/layer'
import { getProjection, reprojectGeoJSON, makePromise } from '../../util'
import * as turf from '@turf/turf'
import { clusterParts, hideable, spreadCluster } from './cluster-spread-maplibre'

export class VectorMapLibreLayer extends VectorLayer {}

;( Layer as any )[ 'vector' ][ 'maplibre' ] = VectorMapLibreLayer

// ---------------------------------------------------------------------------
// Identify support — mirrors the Leaflet vector adapter.
//
// `option.layer` is the spec object produced by .create() above; we stash the
// GeoJSON FeatureCollection on `spec.source.data`, so we can iterate features
// directly (no need to ask MapLibre for tile-clipped fragments).
// ---------------------------------------------------------------------------

;( VectorMapLibreLayer.prototype as any ).getFeaturesInArea = function (
    area: any, _view: any, option: any,
): any[] {
    const spec = option && option.layer
    const data = spec && spec.source && spec.source.data
    if ( !data || !Array.isArray( data.features ) ) return []

    const features: any[] = []

    data.features.forEach( ( ft: any ) => {
        if ( !ft || !ft.geometry ) return
        try {
            switch ( ft.geometry.type ) {
            case 'Polygon':
                if ( turf.intersect( ft, area ) ) features.push( ft )
                break
            case 'MultiPolygon':
                if ( ft.geometry.coordinates.reduce( ( a: boolean, poly: any ) =>
                    a || !!turf.intersect( turf.polygon( poly ), area ), false ) )
                    features.push( ft )
                break
            case 'LineString':
                if ( turf.booleanCrosses( area, ft ) || turf.booleanContains( area, ft ) )
                    features.push( ft )
                break
            case 'MultiLineString': {
                const hit = turf.segmentReduce( ft, ( a: boolean, seg: any ) =>
                    a || turf.booleanCrosses( area, seg ) || turf.booleanContains( area, seg ), false )
                if ( hit ) features.push( ft )
                break
            }
            case 'Point':
            case 'MultiPoint': {
                const inside = turf.coordReduce( ft, ( a: boolean, c: any ) =>
                    a || turf.booleanPointInPolygon( c, area ), false )
                if ( inside ) features.push( ft )
                break
            }
            default:
                console.warn( 'identify: skip', ft.geometry.type )
            }
        } catch ( e ) {
            console.warn( 'identify feature failed:', e, ft )
        }
    } )

    return features
}

const EMPTY = { type: 'FeatureCollection' as const, features: [] }

// Leaflet.markercluster's default colours, which 1.0 showed: green, yellow from 10, orange from 100.
const CLUSTER_1_0 = {
    disc:  'rgba(110, 204, 57, 0.6)',
    ring:  'rgba(181, 226, 140, 0.6)',
    steps: [
        [ 10,  'rgba(240, 194, 12, 0.6)', 'rgba(241, 211, 87, 0.6)' ],
        [ 100, 'rgba(241, 128, 23, 0.6)', 'rgba(253, 156, 115, 0.6)' ],
    ],
}

/**
 * A marker image made for the screen. MapLibre shrinks an icon with one
 * bilinear lookup and no mipmaps, so a 4x PNG breaks up on a 1x screen.
 * Leaflet's <img> got the browser's smoothing; this gives MapLibre the same.
 */
export function screenSizedIcon( img: any, width: number, screenRatio: number ): { data: any, pixelRatio: number } {
    const natural = width ? img.width / width : 1
    if ( !width || natural <= screenRatio ) return { data: img, pixelRatio: natural }

    const w = Math.round( width * screenRatio )
    const h = Math.round( img.height * w / img.width )
    try {
        // One bilinear pass is smooth only down to half size, so halve first.
        let src: any = img
        while ( src.width / 2 >= w ) src = shrink( src, Math.round( src.width / 2 ), Math.round( src.height / 2 ) )
        const out = shrink( src, w, h )
        return { data: out.getContext( '2d' )!.getImageData( 0, 0, w, h ), pixelRatio: w / width }
    } catch ( e ) {
        // No canvas, or a tainted one: MapLibre shrinks it, as before.
        return { data: img, pixelRatio: natural }
    }
}

function shrink( src: any, w: number, h: number ): HTMLCanvasElement {
    const canvas = document.createElement( 'canvas' )
    canvas.width  = w
    canvas.height = h
    const ctx = canvas.getContext( '2d' )
    if ( !ctx ) throw new Error( 'no 2d canvas' )
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage( src, 0, 0, w, h )
    return canvas
}

/**
 * MapLibre's loadImage decodes with createImageBitmap, which can't read an SVG.
 * An <img> can, as Leaflet's marker did in 1.0.
 */
function loadImageElement( url: string ): Promise<HTMLImageElement> {
    return new Promise( ( res, rej ) => {
        const img = new Image()
        img.crossOrigin = 'anonymous'
        img.onload  = () => res( img )
        img.onerror = () => rej( new Error( 'could not load ' + url ) )
        img.src = url
    } )
}

;( VectorMapLibreLayer as any ).create = function ( layers: any[], _zIndex: number ) {
    if ( layers.length !== 1 ) throw new Error( 'only 1 config allowed' )
    const self  = this                   // viewer
    const cfg   = layers[ 0 ].config
    const style = ( [] as any[] ).concat( cfg.style || [] )[ 0 ] || {}

    const id       = '_smk_vec_' + cfg.id
    const fillId   = id + '_fill'
    const lineId   = id + '_line'
    const circleId = id + '_circle'
    const labelId  = id + '_label'

    const opacity = cfg.opacity != null ? cfg.opacity : 1

    // ------------------------------------------------------------------
    // Label config
    //
    // Accepted shapes on cfg.label:
    //   - string                  → attribute name (used as both field and template)
    //   - { field: 'NAME' }       → attribute name only
    //   - { format: '{NAME} ...' } → template; '{attr}' tokens are replaced
    //                               with the feature's property values
    //   - object may also carry: color, size, haloColor, haloWidth, font,
    //     placement ('point'|'line'|'line-center'),
    //     minZoom, maxZoom, allowOverlap, offset (px [x,y])
    //
    // Labels are computed onto a synthetic `_smk_label` property on each
    // feature, so the symbol layer just reads `['get', '_smk_label']`.
    // ------------------------------------------------------------------

    const labelCfg: any = ( typeof cfg.label === 'string' )
        ? { field: cfg.label }
        : ( cfg.label && typeof cfg.label === 'object' ? cfg.label : null )

    const labelTemplate: string | null = labelCfg
        ? ( labelCfg.format || ( labelCfg.field ? '{' + labelCfg.field + '}' : null ) )
        : null

    function formatLabel( props: any ): string {
        if ( !labelTemplate || !props ) return ''
        return labelTemplate.replace( /\{([^{}]+)\}/g, ( _m, key ) => {
            const v = props[ key ]
            return v == null ? '' : String( v )
        } )
    }

    function applyLabels( data: any ): any {
        if ( !labelTemplate || !data || !Array.isArray( data.features ) ) return data
        data.features.forEach( ( ft: any ) => {
            if ( !ft ) return
            if ( !ft.properties ) ft.properties = {}
            ft.properties._smk_label = formatLabel( ft.properties )
        } )
        return data
    }

    const strokeColor   = style.strokeColor   || style.color     || '#3388ff'
    const strokeWidth   = Number( style.strokeWidth || style.weight || 2 )
    const strokeOpacity = ( style.strokeOpacity != null ? Number( style.strokeOpacity )
                          : style.opacity     != null ? Number( style.opacity )
                          : 1 ) * opacity
    const fillColor     = style.fillColor     || strokeColor
    const fillOpacity   = ( style.fillOpacity != null ? Number( style.fillOpacity ) : 0.3 ) * opacity

    // Leaflet obeys stroke: false and fill: false; identify's search area is a fill with no edge.
    const lineOpacity   = style.stroke === false ? 0 : strokeOpacity
    const areaOpacity   = style.fill   === false ? 0 : fillOpacity

    // 1.0 gave a styled point only the colours it named, so a style with none drew nothing.
    const styled        = cfg.style != null
    const namesStroke   = !!( style.strokeColor || style.color )
    const pointLine     = styled && !namesStroke ? 0 : lineOpacity
    const pointFill     = ( styled && !namesStroke && !style.fillColor ) || style.fill === false ? 0
                        : ( fillOpacity || strokeOpacity )

    // A point takes strokeWidth as its diameter and a fixed 2px ring, which is
    // the rule the Leaflet adapter uses. One style config then draws the same
    // dot in either viewer.
    // With no strokeWidth, 1.0's Leaflet kept circleMarker's own 10px radius.
    const radius        = style.radius != null ? Number( style.radius )
                        : style.strokeWidth != null ? strokeWidth / 2
                        : 10
    const pointStroke   = style.radius != null ? Math.max( 1, strokeWidth - 1 ) : 2

    // A marker image replaces the dot, the same as Leaflet's L.icon.
    const markerUrl     = style.markerUrl
        ? self.resolveAttachmentUrl( style.markerUrl, null, 'png' )
        : null
    const markerSize    = ( style.markerSize   || [] ).map( Number )
    const markerOffset  = ( style.markerOffset || [] ).map( Number )
    const iconImageId   = id + '_icon'

    // ------------------------------------------------------------------
    // Clustering — used to prevent point overlap at low zooms.
    //
    // cfg.cluster may be:
    //   - true                      → enable with sensible defaults
    //   - { radius, maxZoom, ... }  → forwarded to the GeoJSON source
    //                                 (radius/maxZoom/minPoints are MapLibre
    //                                 source options); style overrides:
    //                                 color, textColor, textSize, font, opacity,
    //                                 steps (e.g. [ [10,'#f1f075'], [50,'#f28cb1'] ];
    //                                 a third entry is the ring colour)
    //
    // Only Point/MultiPoint inputs cluster; polygons/lines pass through.
    // ------------------------------------------------------------------
    // useClustering is the name the Leaflet adapter and every SMK config use.
    const clusterOpt: any = cfg.cluster != null ? cfg.cluster : cfg.useClustering
    const clusterCfg: any = ( clusterOpt === true )
        ? {}
        : ( clusterOpt && typeof clusterOpt === 'object' ? clusterOpt : null )

    const clusterId        = id + '_cluster'
    const clusterCountId   = id + '_cluster_count'
    const unclusteredId    = id + '_unclustered'

    const sourceObj: any = { type: 'geojson', data: EMPTY }
    if ( clusterCfg ) {
        sourceObj.cluster        = true
        sourceObj.clusterRadius  = clusterCfg.radius   != null ? clusterCfg.radius   : 50
        sourceObj.clusterMaxZoom = clusterCfg.maxZoom  != null ? clusterCfg.maxZoom  : 14
        if ( clusterCfg.minPoints != null ) sourceObj.clusterMinPoints = clusterCfg.minPoints
    }

    // A point is a marker image or a dot. The cluster case and the plain case
    // build theirs from here, with a different filter.
    function pointLayer( layerId: string, filter: any ): any {
        if ( markerUrl ) {
            const w = markerSize[ 0 ]
            const h = markerSize[ 1 ]
            return {
                id:     layerId,
                type:   'symbol',
                source: id,
                filter,
                layout: {
                    'icon-image':            iconImageId,
                    'icon-allow-overlap':    true,
                    'icon-ignore-placement': true,
                    // markerOffset is Leaflet iconAnchor: pixels from the icon's
                    // top left to the point. MapLibre offsets from the centre.
                    ...( w && h && markerOffset.length === 2
                        ? { 'icon-offset': [ w / 2 - markerOffset[ 0 ], h / 2 - markerOffset[ 1 ] ] }
                        : {} ),
                },
            }
        }

        return {
            id:     layerId,
            type:   'circle',
            source: id,
            filter,
            paint: {
                'circle-radius':         radius,
                'circle-color':          fillColor,
                'circle-opacity':        pointFill,
                'circle-stroke-color':   strokeColor,
                'circle-stroke-width':   pointStroke,
                'circle-stroke-opacity': pointLine,
            },
        }
    }

    // MapLibre draws an icon from a registered image, not from a URL.
    function loadIcon(): Promise<void> {
        if ( !markerUrl || !self.map || !self.map.loadImage ) return Promise.resolve()
        if ( self.map.hasImage( iconImageId ) ) return Promise.resolve()

        const screenRatio = () => self.map.getPixelRatio ? self.map.getPixelRatio() : ( window.devicePixelRatio || 1 )

        return Promise.resolve( self.map.loadImage( markerUrl ) )
            .then( ( res: any ) => res && res.data ? res.data : res )
            .catch( () => loadImageElement( markerUrl ) )
            .then( ( img: any ) => {
                if ( !img || self.map.hasImage( iconImageId ) ) return

                let madeFor = screenRatio()
                const add = () => {
                    const icon = screenSizedIcon( img, markerSize[ 0 ], madeFor )
                    self.map.addImage( iconImageId, icon.data, { pixelRatio: icon.pixelRatio } )
                }
                add()

                // A browser zoom changes the pixel ratio and resizes the map.
                if ( self.map.on ) self.map.on( 'resize', () => {
                    if ( screenRatio() === madeFor || !self.map.hasImage( iconImageId ) ) return
                    madeFor = screenRatio()
                    self.map.removeImage( iconImageId )
                    add()
                } )
            } )
            .catch( ( e: any ) => {
                console.warn( 'vector maplibre layer "' + cfg.id + '" marker load failed:', e )
            } )
    }

    const spec: any = {
        sourceId: id,
        source:   sourceObj,
        layers: [
            {
                id:     fillId,
                type:   'fill',
                source: id,
                filter: [ 'in', [ 'geometry-type' ], [ 'literal', [ 'Polygon', 'MultiPolygon' ] ] ],
                paint:  {
                    'fill-color':         fillColor,
                    'fill-opacity':       areaOpacity,
                    ...( style.stroke === false ? {} : { 'fill-outline-color': strokeColor } ),
                },
            },
            {
                id:     lineId,
                type:   'line',
                source: id,
                filter: [ 'in', [ 'geometry-type' ], [ 'literal', [ 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon' ] ] ],
                paint: {
                    'line-color':   strokeColor,
                    'line-width':   strokeWidth,
                    'line-opacity': lineOpacity,
                },
            },
        ],
    }

    if ( clusterCfg ) {
        // 1.0's Leaflet.markercluster: a 30px disc in a 5px lighter ring, 40px across.
        // A Config colour gets a ring of itself at half opacity.
        const custom = clusterCfg.color != null || ( Array.isArray( clusterCfg.steps ) && clusterCfg.steps.length > 0 )
        const steps: any[] = custom ? ( clusterCfg.steps || [] ) : CLUSTER_1_0.steps

        const discExpr: any[] = [ 'step', [ 'get', 'point_count' ], custom ? ( clusterCfg.color || fillColor ) : CLUSTER_1_0.disc ]
        const ringExpr: any[] = [ 'step', [ 'get', 'point_count' ], custom ? discExpr[ 2 ] : CLUSTER_1_0.ring ]
        steps.forEach( ( s: any ) => {
            const threshold = Array.isArray( s ) ? s[ 0 ] : s.threshold
            const disc      = Array.isArray( s ) ? s[ 1 ] : s.color
            discExpr.push( threshold, disc )
            ringExpr.push( threshold, Array.isArray( s ) ? ( s[ 2 ] ?? disc ) : ( s.ring ?? disc ) )
        } )
        // MapLibre rejects a step with no stops, and then the cluster layer is gone.
        const byCount = ( e: any[] ) => e.length > 3 ? e : e[ 2 ]

        const clusterLayer = {
            id:     clusterId,
            type:   'circle',
            source: id,
            filter: [ 'has', 'point_count' ],
            paint: {
                'circle-color':          byCount( discExpr ),
                'circle-radius':         15,
                'circle-opacity':        ( clusterCfg.opacity != null ? clusterCfg.opacity : 1 ) * opacity,
                'circle-stroke-color':   byCount( ringExpr ),
                'circle-stroke-width':   5,
                'circle-stroke-opacity': ( custom ? 0.5 : 1 ) * opacity,
            },
        }

        const countLayer = {
            id:     clusterCountId,
            type:   'symbol',
            source: id,
            filter: [ 'has', 'point_count' ],
            layout: {
                'text-field':         [ 'get', 'point_count_abbreviated' ],
                'text-font':          clusterCfg.font || [ 'Open Sans Regular', 'Arial Unicode MS Regular' ],
                'text-size':          clusterCfg.textSize != null ? clusterCfg.textSize : 12,
                'text-allow-overlap': true,
            },
            paint: {
                'text-color': clusterCfg.textColor || '#000',
            },
        }

        const unclusteredLayer = pointLayer( unclusteredId, [ '!', [ 'has', 'point_count' ] ] )
        spec.layers.push( hideable( clusterLayer ), hideable( countLayer ), unclusteredLayer )

        // Click a cluster → zoom to its expansion zoom, and spread it as 1.0 did.
        spec._smk_onAdd = function ( map: any ) {
            let stopSpread = () => {}
            function onClick( e: any ) {
                const features = map.queryRenderedFeatures( e.point, { layers: [ clusterId ] } )
                const f = features && features[ 0 ]
                if ( !f ) return
                // A Leaflet cluster click never reached the map, so 1.0 did not identify.
                if ( self.clickTimeout ) {
                    clearTimeout( self.clickTimeout )
                    self.clickTimeout = null
                }
                const src = map.getSource( id )
                if ( !src || !src.getClusterExpansionZoom ) return
                const cid = f.properties.cluster_id
                const still = window.matchMedia?.( '(prefers-reduced-motion: reduce)' ).matches
                const parts = still || !src.getClusterChildren ? Promise.resolve( null ) : clusterParts( src, cid )
                Promise.all( [ src.getClusterExpansionZoom( cid ), parts ] ).then( ( [ zoom, parts ]: any[] ) => {
                    stopSpread()
                    if ( !parts ) return map.easeTo( { center: f.geometry.coordinates, zoom } )
                    stopSpread = spreadCluster( {
                        map, sourceId: id, layers: [ clusterLayer, countLayer, unclusteredLayer ], cluster: f, parts, zoom,
                    } )
                } ).catch( () => { /* ignore */ } )
            }
            map.on( 'click', clusterId, onClick )
            map.on( 'mouseenter', clusterId, () => { map.getCanvas().style.cursor = 'pointer' } )
            map.on( 'mouseleave', clusterId, () => { map.getCanvas().style.cursor = '' } )
            return function () {
                stopSpread()
                map.off( 'click', clusterId, onClick )
            }
        }
    } else {
        spec.layers.push( pointLayer( circleId,
            [ 'in', [ 'geometry-type' ], [ 'literal', [ 'Point', 'MultiPoint' ] ] ] ) )
    }

    // ------------------------------------------------------------------
    // Heatmap — alternative way to handle dense/overlapping point data.
    //
    // cfg.heatmap may be:
    //   - true                 → enable with sensible defaults
    //   - { ... }              → overrides:
    //       weight     : number | maplibre expression       (default 1)
    //       weightField: string                              (use a feature
    //                                                          property as weight)
    //       intensity  : number | [zoom→value] stops         (default 1→3)
    //       radius     : number | [zoom→value] stops         (default 8→30)
    //       opacity    : number | [zoom→value] stops         (default 1, fades
    //                                                          out at maxZoom)
    //       colorRamp  : array of [t, color] pairs (t in 0..1) — palette for
    //                    heatmap-density. Default is the MapLibre example ramp.
    //       maxZoom    : number — above this, heatmap fades and points show.
    //       minZoom    : number — heatmap appears at this zoom and below.
    //       showPoints : boolean — also render the underlying points above
    //                     `maxZoom` (default true).
    //
    // Heatmap and cluster are independent; cluster always wins for the
    // unclustered points layer (since the source is clustered).
    // ------------------------------------------------------------------
    const heatOpt: any = cfg.heatmap != null ? cfg.heatmap : cfg.useHeatmap
    const heatCfg: any = ( heatOpt === true )
        ? {}
        : ( heatOpt && typeof heatOpt === 'object' ? heatOpt : null )

    if ( heatCfg ) {
        const heatId   = id + '_heat'
        const heatMin  = heatCfg.minZoom != null ? heatCfg.minZoom : 0
        const heatMax  = heatCfg.maxZoom != null ? heatCfg.maxZoom : 15

        const weightExpr: any = heatCfg.weight != null
            ? heatCfg.weight
            : ( heatCfg.weightField
                ? [ 'coalesce', [ 'to-number', [ 'get', heatCfg.weightField ] ], 0 ]
                : 1 )

        const ramp: any[] = Array.isArray( heatCfg.colorRamp ) && heatCfg.colorRamp.length
            ? heatCfg.colorRamp
            : [
                [ 0,    'rgba(33,102,172,0)' ],
                [ 0.2,  'rgb(103,169,207)' ],
                [ 0.4,  'rgb(209,229,240)' ],
                [ 0.6,  'rgb(253,219,199)' ],
                [ 0.8,  'rgb(239,138,98)' ],
                [ 1,    'rgb(178,24,43)' ],
            ]
        const colorExpr: any[] = [ 'interpolate', [ 'linear' ], [ 'heatmap-density' ] ]
        ramp.forEach( ( s: any ) => {
            const t = Array.isArray( s ) ? s[ 0 ] : s.t
            const c = Array.isArray( s ) ? s[ 1 ] : s.color
            colorExpr.push( t, c )
        } )

        function zoomStops( v: any, lo: any, hi: any ) {
            if ( v == null ) return [ 'interpolate', [ 'linear' ], [ 'zoom' ], heatMin, lo, heatMax, hi ]
            if ( Array.isArray( v ) ) {
                const out: any[] = [ 'interpolate', [ 'linear' ], [ 'zoom' ] ]
                v.forEach( ( s: any ) => { out.push( s[ 0 ], s[ 1 ] ) } )
                return out
            }
            return v
        }

        spec.layers.push( {
            id:     heatId,
            type:   'heatmap',
            source: id,
            filter: [ 'in', [ 'geometry-type' ], [ 'literal', [ 'Point', 'MultiPoint' ] ] ],
            maxzoom: heatMax + ( heatCfg.showPoints === false ? 24 : 1 ),
            minzoom: heatMin,
            paint: {
                'heatmap-weight':    weightExpr,
                'heatmap-intensity': zoomStops( heatCfg.intensity, 1, 3 ),
                'heatmap-radius':    zoomStops( heatCfg.radius,    8, 30 ),
                'heatmap-color':     colorExpr,
                'heatmap-opacity':   heatCfg.opacity != null
                    ? heatCfg.opacity
                    : [ 'interpolate', [ 'linear' ], [ 'zoom' ], heatMax - 1, opacity, heatMax + 1, 0 ],
            },
        } )
    }

    if ( labelTemplate ) {
        const placement = labelCfg.placement === 'line' || labelCfg.placement === 'line-center'
            ? labelCfg.placement
            : 'point'

        const symbolLayer: any = {
            id:     labelId,
            type:   'symbol',
            source: id,
            // When clustering, hide labels on the cluster aggregate features.
            ...( clusterCfg ? { filter: [ '!', [ 'has', 'point_count' ] ] } : {} ),
            minzoom: labelCfg.minZoom != null ? labelCfg.minZoom : 0,
            maxzoom: labelCfg.maxZoom != null ? labelCfg.maxZoom : 24,
            layout: {
                'text-field':         [ 'get', '_smk_label' ],
                'text-font':          labelCfg.font || [ 'Open Sans Regular', 'Arial Unicode MS Regular' ],
                'text-size':          labelCfg.size  != null ? labelCfg.size  : 12,
                'text-allow-overlap': !!labelCfg.allowOverlap,
                'text-ignore-placement': !!labelCfg.allowOverlap,
                'text-anchor':        labelCfg.anchor || 'center',
                'text-offset':        labelCfg.offset || [ 0, 0 ],
                'symbol-placement':   placement,
            },
            paint: {
                'text-color':      labelCfg.color     || '#222',
                'text-halo-color': labelCfg.haloColor || '#fff',
                'text-halo-width': labelCfg.haloWidth != null ? labelCfg.haloWidth : 1.5,
                'text-opacity':    ( labelCfg.opacity != null ? labelCfg.opacity : 1 ) * opacity,
            },
        }
        ;( spec.layers as any[] ).push( symbolLayer )
    }

    // ------------------------------------------------------------------
    // Wire up dynamic load/clear (used by ToolInternalLayers etc.).
    // The handlers must work both before and after the source has been
    // added to the map. We always stash the latest data on `spec.source.data`
    // so that if the layer is hidden (source removed) and later re-shown,
    // `addViewerLayer` recreates the source pre-populated — no waiting for
    // the next provider tick to repaint.
    // ------------------------------------------------------------------

    const layerCfg: any = layers[ 0 ]

    layerCfg.loadLayer = function ( data: any ) {
        const labelled = applyLabels( data ) || EMPTY
        spec.source.data = labelled
        layerCfg.loadCache = labelled
        const src = self.map && self.map.getSource && self.map.getSource( id )
        if ( src ) src.setData( labelled )
    }

    layerCfg.clearLayer = function () {
        spec.source.data = EMPTY
        layerCfg.loadCache = null
        const src = self.map && self.map.getSource && self.map.getSource( id )
        if ( src ) src.setData( EMPTY )
    }

    // ------------------------------------------------------------------
    // Initial data load
    // ------------------------------------------------------------------

    function setInitial( data: any ) {
        const labelled = applyLabels( data )
        if ( labelled ) ( spec.source as any ).data = labelled
        // If addViewerLayer has already run, push to the live source too.
        const src = self.map && self.map.getSource && self.map.getSource( id )
        if ( src && labelled ) src.setData( labelled )
        return spec
    }

    function flushCache() {
        if ( layerCfg.loadCache ) {
            const cached = layerCfg.loadCache
            layerCfg.loadCache = null
            layerCfg.loadLayer( cached )
        }
        return spec
    }

    const projectPromise: Promise<( pt: number[] ) => number[]> = cfg.projection
        ? getProjection( cfg.projection )
        : Promise.resolve( ( pt: number[] ) => pt )

    return loadIcon().then( () => projectPromise ).then( function ( reproject ) {
        function project( data: any ) {
            return cfg.projection && data ? reprojectGeoJSON( data, reproject ) : data
        }

        // Internal layer: no remote data, source starts empty
        if ( cfg.isInternal ) return flushCache()

        const url = cfg.dataUrl
            ? self.resolveAttachmentUrl( cfg.dataUrl, cfg.id, 'json' )
            : null

        if ( !url ) return flushCache()

        if ( url.startsWith( 'data:' ) ) {
            try {
                const json = JSON.parse( decodeURIComponent( url.replace( /^data:application\/json,/, '' ) ) )
                return setInitial( project( json ) )
            } catch ( e ) {
                console.warn( 'vector maplibre layer "' + cfg.id + '" inline parse failed:', e )
                return flushCache()
            }
        }

        return fetch( url )
            .then( ( r: Response ) => {
                if ( !r.ok ) throw new Error( 'Failed requesting ' + url + ': ' + r.status )
                return r.json()
            } )
        .then( ( data: any ) => setInitial( project( data ) ) )
        .catch( ( e: any ) => {
            console.warn( 'vector maplibre layer "' + cfg.id + '" load failed:', e )
            return flushCache()
        } )
    } )
}

export default VectorMapLibreLayer
