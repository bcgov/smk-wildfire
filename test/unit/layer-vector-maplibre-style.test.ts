/**
 * The maplibre vector layer must draw a point the way the leaflet one does.
 *
 * Three faults, all seen on the BC Wildfire map:
 *
 * 1. A point took `radius` (default 5) and a stroke of `strokeWidth - 1`. The
 *    leaflet adapter takes `strokeWidth / 2` as the radius and a fixed 2px
 *    ring, so an incident dot came out too big with a halo three times too
 *    wide.
 * 2. `markerUrl` was ignored, so a layer with an icon drew a plain circle.
 * 3. Clustering read `cfg.cluster`, but every SMK config says `useClustering`.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest'
// maplibre-gl's own validator, so a layer MapLibre would refuse fails here too.
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec'

let VectorMapLibreLayer: any

beforeAll( async () => {
    ( { VectorMapLibreLayer } =
        await import( '../../src/smk/viewer-maplibre/layer/layer-vector-maplibre' ) )
} )

// A viewer with only the surface .create() reads.
function fakeViewer( option: { image?: any } = {} ) {
    const images: Record<string, any> = {}
    return {
        images,
        resolveAttachmentUrl: ( url: string ) => 'https://example.com' + url,
        map: {
            hasImage: ( id: string ) => id in images,
            addImage: ( id: string, img: any, opt: any ) => { images[ id ] = { img, opt } },
            loadImage: () => Promise.resolve( option.image || { data: { width: 48, height: 48 } } ),
            // A 2x screen takes the 48px image as it is; jsdom has no canvas to shrink it.
            getPixelRatio: () => 2,
            getSource: () => undefined,
        },
    }
}

function create( viewer: any, config: any ) {
    return Promise.resolve(
        VectorMapLibreLayer.create.call( viewer, [ { config } ], 0 )
    )
}

function layerById( spec: any, suffix: string ) {
    return spec.layers.find( ( l: any ) => l.id.endsWith( suffix ) )
}

describe( 'point style', () => {
    it( 'takes strokeWidth as the diameter and a 2px ring', async () => {
        const spec = await create( fakeViewer(), {
            id:    'out-of-control',
            style: {
                strokeWidth:   '7',
                strokeColor:   '#00000069',
                strokeOpacity: '1',
                fillColor:     '#FF0000',
                fillOpacity:   '1',
                fill:          true,
            },
        } )

        const circle = layerById( spec, '_circle' )
        expect( circle.type ).toBe( 'circle' )
        expect( circle.paint[ 'circle-radius' ] ).toBe( 3.5 )
        expect( circle.paint[ 'circle-stroke-width' ] ).toBe( 2 )
        expect( circle.paint[ 'circle-stroke-color' ] ).toBe( '#00000069' )
        expect( circle.paint[ 'circle-stroke-opacity' ] ).toBe( 1 )
        expect( circle.paint[ 'circle-color' ] ).toBe( '#FF0000' )
    } )

    it( 'keeps an explicit radius, and then the stroke is the width', async () => {
        const spec = await create( fakeViewer(), {
            id: 'explicit', style: { radius: 10, strokeWidth: 4 },
        } )

        const circle = layerById( spec, '_circle' )
        expect( circle.paint[ 'circle-radius' ] ).toBe( 10 )
        expect( circle.paint[ 'circle-stroke-width' ] ).toBe( 3 )
    } )

    it( 'answers a 10px dot when the style says nothing, as 1.0 Leaflet did', async () => {
        const spec = await create( fakeViewer(), { id: 'bare' } )

        const circle = layerById( spec, '_circle' )
        expect( circle.paint[ 'circle-radius' ] ).toBe( 10 )
    } )
} )

describe( 'what 1.0 Leaflet left undrawn', () => {
    it( 'draws no edge for stroke: false, as identify search-area asks', async () => {
        const spec = await create( fakeViewer(), {
            id: 'search-area', style: { stroke: false, fill: true, fillColor: '#548ADB', fillOpacity: 0.3 },
        } )

        const fill = layerById( spec, '_fill' )
        expect( fill.paint[ 'fill-opacity' ] ).toBe( 0.3 )
        expect( fill.paint[ 'fill-outline-color' ] ).toBeUndefined()
        expect( layerById( spec, '_line' ).paint[ 'line-opacity' ] ).toBe( 0 )
    } )

    it( 'draws no fill for fill: false', async () => {
        const spec = await create( fakeViewer(), { id: 'outline', style: { fill: false, strokeColor: 'red' } } )

        expect( layerById( spec, '_fill' ).paint[ 'fill-opacity' ] ).toBe( 0 )
        expect( layerById( spec, '_line' ).paint[ 'line-opacity' ] ).toBe( 1 )
    } )

    it( 'draws nothing for a styled point that names no colour and no marker', async () => {
        const spec = await create( fakeViewer(), {
            id: 'location', style: { markerUrl: null, markerSize: [ 40, 40 ], markerOffset: [ 20, 20 ] },
        } )

        const circle = layerById( spec, '_circle' )
        expect( circle.paint[ 'circle-opacity' ] ).toBe( 0 )
        expect( circle.paint[ 'circle-stroke-opacity' ] ).toBe( 0 )
    } )

    it( 'fills a styled point that names only a fill colour, with no ring', async () => {
        const spec = await create( fakeViewer(), { id: 'dot', style: { fillColor: 'red', fillOpacity: 1 } } )

        const circle = layerById( spec, '_circle' )
        expect( circle.paint[ 'circle-opacity' ] ).toBe( 1 )
        expect( circle.paint[ 'circle-stroke-opacity' ] ).toBe( 0 )
    } )
} )

describe( 'markerUrl', () => {
    it( 'makes a symbol layer and registers the image', async () => {
        const viewer = fakeViewer()
        const spec = await create( viewer, {
            id:    'fire-of-note',
            style: {
                markerUrl:    '/assets/images/local_fire_department.png',
                markerSize:   [ '24', '24' ],
                markerOffset: [ '12', '12' ],
            },
        } )

        const symbol = layerById( spec, '_circle' )
        expect( symbol.type ).toBe( 'symbol' )
        expect( symbol.layout[ 'icon-image' ] ).toBe( '_smk_vec_fire-of-note_icon' )
        // A 24px icon anchored at its centre needs no offset.
        expect( symbol.layout[ 'icon-offset' ] ).toEqual( [ 0, 0 ] )

        const image = viewer.images[ '_smk_vec_fire-of-note_icon' ]
        expect( image ).toBeTruthy()
        // A 48px image drawn at 24px is two device pixels to the CSS pixel.
        expect( image.opt.pixelRatio ).toBe( 2 )
    } )

    it( 'states the offset when the anchor is not the centre', async () => {
        const spec = await create( fakeViewer(), {
            id:    'pin',
            style: { markerUrl: '/pin.png', markerSize: [ 25, 41 ], markerOffset: [ 12, 41 ] },
        } )

        const symbol = layerById( spec, '_circle' )
        expect( symbol.layout[ 'icon-offset' ] ).toEqual( [ 0.5, -20.5 ] )
    } )

    it( 'does not fail the layer when the image cannot be read', async () => {
        const viewer = fakeViewer()
        viewer.map.loadImage = () => Promise.reject( new Error( '404' ) )
        vi.spyOn( console, 'warn' ).mockImplementation( () => {} )
        // jsdom never loads an <img>; a browser fires error for a 404.
        vi.stubGlobal( 'Image', fakeImage( false ) )

        try {
            const spec = await create( viewer, {
                id: 'broken', style: { markerUrl: '/gone.png', markerSize: [ 24, 24 ] },
            } )

            expect( layerById( spec, '_circle' ).type ).toBe( 'symbol' )
            expect( viewer.images ).toEqual( {} )
        } finally {
            vi.unstubAllGlobals()
        }
    } )

    it( 'loads an SVG marker through an <img> when MapLibre cannot decode it', async () => {
        const viewer = fakeViewer()
        // MapLibre decodes with createImageBitmap, which can't read an SVG.
        viewer.map.loadImage = () => Promise.reject( new Error( 'The source image could not be decoded.' ) )
        vi.stubGlobal( 'Image', fakeImage( true ) )

        try {
            await create( viewer, {
                id: 'svg', style: { markerUrl: '/incident.svg', markerSize: [ 30, 30 ] },
            } )
            await new Promise( r => setTimeout( r, 0 ) )

            const added = Object.values( viewer.images ) as any[]
            expect( added ).toHaveLength( 1 )
            expect( added[ 0 ].img.src ).toBe( 'https://example.com/incident.svg' )
        } finally {
            vi.unstubAllGlobals()
        }
    } )
} )

// An <img> that loads (a 60px square) or fails, as a browser's would.
function fakeImage( loads: boolean ) {
    return class {
        width  = 60
        height = 60
        crossOrigin = ''
        onload:  ( () => void ) | null = null
        onerror: ( () => void ) | null = null
        private url = ''
        get src() { return this.url }
        set src( url: string ) {
            this.url = url
            setTimeout( () => { loads ? this.onload?.() : this.onerror?.() } )
        }
    }
}

describe( 'useClustering and useHeatmap', () => {
    it( 'clusters the source when useClustering is true', async () => {
        const spec = await create( fakeViewer(), {
            id: 'out', useClustering: true, style: { strokeWidth: '7', fillColor: '#5c6671' },
        } )

        expect( spec.source.cluster ).toBe( true )
        expect( layerById( spec, '_cluster' ) ).toBeTruthy()
        expect( layerById( spec, '_unclustered' ).paint[ 'circle-radius' ] ).toBe( 3.5 )
    } )

    it( 'draws the cluster as 1.0 did: 40px, green to orange by count, black number', async () => {
        const spec = await create( fakeViewer(), {
            id: 'out', useClustering: true, style: { strokeWidth: '7', fillColor: '#5c6671' },
        } )
        const paint = layerById( spec, '_cluster' ).paint

        expect( paint[ 'circle-radius' ] + paint[ 'circle-stroke-width' ] ).toBe( 20 )
        expect( paint[ 'circle-color' ] ).toEqual( [ 'step', [ 'get', 'point_count' ],
            'rgba(110, 204, 57, 0.6)', 10, 'rgba(240, 194, 12, 0.6)', 100, 'rgba(241, 128, 23, 0.6)' ] )
        expect( paint[ 'circle-stroke-color' ][ 2 ] ).toBe( 'rgba(181, 226, 140, 0.6)' )
        expect( layerById( spec, '_cluster_count' ).paint[ 'text-color' ] ).toBe( '#000' )
    } )

    it( 'rings a Config colour with itself at half opacity', async () => {
        const spec = await create( fakeViewer(), {
            id: 'out', useClustering: { color: '#5c6671', textColor: '#fff', font: [ 'Arial Bold' ] }, style: {},
        } )
        const paint = layerById( spec, '_cluster' ).paint

        // A plain colour: MapLibre rejects a step with no stops.
        expect( paint[ 'circle-color' ] ).toBe( '#5c6671' )
        expect( paint[ 'circle-stroke-color' ] ).toBe( '#5c6671' )
        // The last value is the opacity when no spread hides the cluster.
        expect( paint[ 'circle-stroke-opacity' ].at( -1 ) ).toBe( 0.5 )
        expect( paint[ 'circle-opacity' ].at( -1 ) ).toBe( 1 )
        const count = layerById( spec, '_cluster_count' )
        expect( count.paint[ 'text-color' ] ).toBe( '#fff' )
        expect( count.layout[ 'text-font' ] ).toEqual( [ 'Arial Bold' ] )
    } )

    it.each( [
        [ 'the 1.0 default', true ],
        [ 'one Config colour', { color: '#5c6671', textColor: '#fff' } ],
        [ 'Config steps', { color: '#b00020', steps: [ [ 5, '#ffb199' ], [ 50, '#b00020' ] ] } ],
    ] )( 'gives MapLibre cluster layers it accepts, with %s', async ( _name, useClustering ) => {
        const spec = await create( fakeViewer(), { id: 'out', useClustering, style: { fillColor: '#5c6671' } } )
        const style = {
            version: 8, glyphs: 'https://example.com/{fontstack}/{range}.pbf',
            sources: { [ spec.sourceId || spec.layers[ 0 ].source ]: spec.source },
            layers:  spec.layers.filter( ( l: any ) => /_cluster/.test( l.id ) ),
        }

        expect( validateStyleMin( style as any ).map( ( e: any ) => e.message ) ).toEqual( [] )
    } )

    it( 'zooms in on a cluster click and stops the identify the viewer queued', async () => {
        vi.useFakeTimers()
        const viewer: any = fakeViewer()
        const spec = await create( viewer, { id: 'out', useClustering: true, style: {} } )
        const clicks: Record<string, Function> = {}
        const easeTo = vi.fn()
        const map = {
            on: ( type: string, layer: any, fn?: Function ) => { if ( type === 'click' ) clicks[ layer ] = fn! },
            off: () => {},
            getCanvas: () => ( { style: {} } ),
            queryRenderedFeatures: () => [ { properties: { cluster_id: 7 }, geometry: { coordinates: [ -123, 50 ] } } ],
            getSource: () => ( { getClusterExpansionZoom: () => Promise.resolve( 9 ) } ),
            easeTo,
        }
        spec._smk_onAdd( map )
        const picked = vi.fn()
        // As the viewer's own map click does, before the layer's click runs.
        viewer.clickTimeout = setTimeout( picked, 300 )

        const onCluster = Object.keys( clicks ).find( ( k ) => k.endsWith( '_cluster' ) )!
        clicks[ onCluster ]( { point: { x: 1, y: 1 } } )
        await vi.runAllTimersAsync()
        vi.useRealTimers()

        expect( picked ).not.toHaveBeenCalled()
        expect( easeTo ).toHaveBeenCalledWith( { center: [ -123, 50 ], zoom: 9 } )
    } )

    it( 'leaves the source alone when useClustering is false', async () => {
        const spec = await create( fakeViewer(), { id: 'holding', useClustering: false } )

        expect( spec.source.cluster ).toBeUndefined()
        expect( layerById( spec, '_circle' ) ).toBeTruthy()
    } )

    it( 'adds a heatmap layer when useHeatmap is true', async () => {
        const spec = await create( fakeViewer(), { id: 'heat', useHeatmap: true } )

        expect( layerById( spec, '_heat' ).type ).toBe( 'heatmap' )
    } )
} )
