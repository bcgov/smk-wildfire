/**
 * The scale tool's "1 : N" and ruler come from the viewer's getView.
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { Viewer } from '../../src/smk/viewer'

let ViewerMapLibre: any

beforeAll( async () => {
    ;( window as any ).SMK = { UTIL: {}, TYPE: {}, COMPONENT: {}, MAP: {}, VIEWER: {} }
    ;( globalThis as any ).maplibregl = { Map: class {}, AttributionControl: class {} }
    ;( { ViewerMapLibre } = await import( '../../src/smk/viewer-maplibre/viewer-maplibre' ) )
} )

afterEach( () => { vi.restoreAllMocks() } )

describe( 'pixelsToMillimeters', () => {
    it( 'measures a laid-out element, not a display:none one, which measures 0', () => {
        // As a browser does: an element with display:none has no box.
        vi.spyOn( HTMLElement.prototype, 'getBoundingClientRect' ).mockImplementation( function ( this: HTMLElement ) {
            const height = this.style.display === 'none' ? 0 : 3.78
            return { height, width: 1 } as DOMRect
        } )

        expect( new Viewer().pixelsToMillimeters( 378 ) ).toBeCloseTo( 100, 6 )
    } )

    it( 'takes the CSS millimetre when nothing can be measured, not one pixel', () => {
        // jsdom lays nothing out.
        expect( new Viewer().pixelsToMillimeters( 96 ) ).toBeCloseTo( 25.4, 6 )
    } )
} )

describe( 'maplibre getView', () => {
    function viewOf( unproject: ( p: number[] ) => any ) {
        const v = Object.create( ViewerMapLibre.prototype )
        v.screenpixelsToMeters = 100 / ( 96 / 25.4 ) / 1000
        v.map = {
            getCenter: () => ( { lat: 50, lng: -120 } ),
            getBounds: () => ( { getWest: () => -121, getSouth: () => 49, getEast: () => -119, getNorth: () => 51 } ),
            getCanvas: () => ( { clientWidth: 1000, clientHeight: 700 } ),
            getZoom:   () => 10,
            unproject,
        }
        return v.getView()
    }

    it( 'measures across the middle of the map, where a tilted map or a globe is true', () => {
        const asked: number[][] = []
        viewOf( p => { asked.push( p ); return { lng: -120 + p[ 0 ] / 100000, lat: 50 } } )
        expect( asked ).toEqual( [ [ 450, 350 ], [ 550, 350 ] ] )
    } )

    it( 'gives a scale factor for a 96 dpi screen', () => {
        // 100 px across the middle is 1 km, so a pixel is 10 m and 0.2646 mm.
        const view = viewOf( p => ( { lng: -120 + ( p[ 0 ] - 450 ) * 10 / ( 111320 * Math.cos( 50 * Math.PI / 180 ) ), lat: 50 } ) )
        expect( view.metersPerPixel ).toBeCloseTo( 10, 1 )
        expect( view.scale / 37795 ).toBeCloseTo( 1, 2 )
    } )
} )
