/**
 * The MapLibre viewer can open in 3D, placed by the same camera the esri3d
 * viewer takes: { position: { longitude, latitude, z }, tilt, heading, fov }.
 */
import { describe, it, expect, beforeAll } from 'vitest'

let ViewerMapLibre: any
let cameraOptions: any
let verticalFov: any

beforeAll( async () => {
    ;( window as any ).SMK = { UTIL: {}, TYPE: {}, COMPONENT: {}, MAP: {}, VIEWER: {} }
    ;( globalThis as any ).maplibregl = { Map: class {}, AttributionControl: class {} }
    ;( { ViewerMapLibre, cameraOptions, verticalFov } = await import( '../../src/smk/viewer-maplibre/viewer-maplibre' ) )
} )

/** Records what the viewer asks of the map. */
function fakeMap() {
    const toggle = () => ( { enable() {}, disable() {}, enableRotation() {}, disableRotation() {} } )
    const map: any = {
        calls: [] as any[],
        pitch: 0,
        fov:   36.87,
        dragRotate:      toggle(),
        touchZoomRotate: toggle(),
        keyboard:        toggle(),
        touchPitch:      toggle(),
        getCanvas:  () => ( { clientWidth: 1600, clientHeight: 900 } ),
        getPitch:   () => map.pitch,
        getZoom:    () => 5,
        getSource:  () => null,
        addSource( id: string, spec: any ) { map.calls.push( [ 'addSource', id, spec ] ) },
        setTerrain( t: any )               { map.calls.push( [ 'setTerrain', t ] ) },
        easeTo( o: any )                   { map.calls.push( [ 'easeTo', o ] ); if ( o.pitch != null ) map.pitch = o.pitch },
        jumpTo( o: any )                   { map.calls.push( [ 'jumpTo', o ] ) },
        fitBounds( b: any )                { map.calls.push( [ 'fitBounds', b ] ) },
        setVerticalFieldOfView( f: number ) { map.fov = f },
        setProjection( p: any )            { map.calls.push( [ 'setProjection', p ] ) },
        setSky( _s: any )                  {},
        classes: new Set<string>(),
        getContainer: () => ( { classList: { toggle: ( c: string, on: boolean ) => on ? map.classes.add( c ) : map.classes.delete( c ) } } ),
        calculateCameraOptionsFromCameraLngLatAltRotation( ll: any, alt: number, bearing: number, pitch: number, roll?: number ) {
            return { from: { ll, alt, bearing, pitch, roll, fov: map.fov } }
        },
    }
    return map
}

function viewer( location?: any ) {
    const v = Object.create( ViewerMapLibre.prototype )
    v.map  = fakeMap()
    v.mode = '2d'
    v.demConfig    = { url: 'dem/{z}/{x}/{y}.png', encoding: 'terrarium', tileSize: 256, maxzoom: 15, exaggeration: 1.2 }
    v.homeLocation = location
    return v
}

const camera = { fov: 55, heading: 0, tilt: 25.5, position: { latitude: 41, longitude: -124, z: 2500000 } }

describe( 'verticalFov', () => {
    it( 'narrows a diagonal angle to the frame height', () => {
        // A square frame: tan(v/2) = tan(d/2) / sqrt(2).
        const v = verticalFov( 90, 100, 100 )
        expect( Math.tan( v * Math.PI / 360 ) ).toBeCloseTo( 1 / Math.SQRT2, 6 )
        expect( verticalFov( 55, 1600, 900 ) ).toBeLessThan( 55 )
    } )

    it( 'keeps the angle when the frame has no size yet', () => {
        expect( verticalFov( 55, 0, 0 ) ).toBe( 55 )
    } )
} )

describe( 'cameraOptions', () => {
    it( 'places the MapLibre camera where the esri3d camera was', () => {
        const map = fakeMap()
        const opt = cameraOptions( map, camera )
        // roll: MapLibre answers roll: undefined without it, and jumpTo fails on that.
        expect( opt.from ).toMatchObject( { ll: [ -124, 41 ], alt: 2500000, bearing: 0, pitch: 25.5, roll: 0 } )
        // The field of view is set before the camera is placed.
        expect( opt.from.fov ).toBeCloseTo( verticalFov( 55, 1600, 900 ), 6 )
    } )

    it( 'takes x / y for the position as well', () => {
        const opt = cameraOptions( fakeMap(), { position: { x: -120, y: 50, z: 1000 } } )
        expect( opt.from ).toMatchObject( { ll: [ -120, 50 ], alt: 1000, bearing: 0, pitch: 0 } )
    } )
} )

describe( 'setView in 3D', () => {
    it( 'uses the camera, which takes precedence over the center and zoom', () => {
        const v = viewer()
        v.mode = '3d'
        v.setView( { center: [ -126, 56 ], zoom: 5, camera } )
        const [ [ call, opt ] ] = v.map.calls
        expect( call ).toBe( 'jumpTo' )
        expect( opt.from.pitch ).toBe( 25.5 )
    } )

    it( 'stays flat and north up in 2D, ignoring the camera', () => {
        const v = viewer()
        v.setView( { center: [ -126, 56 ], zoom: 5, camera } )
        expect( v.map.calls ).toEqual( [ [ 'jumpTo', { center: [ -126, 56 ], zoom: 5 } ] ] )
    } )
} )

describe( 'setMode', () => {
    it( 'turns to the start camera\'s tilt, with terrain', () => {
        const v = viewer( { camera } )
        v.setMode( '3d', { animate: false } )
        expect( v.mode ).toBe( '3d' )
        expect( v.map.calls.find( ( c: any ) => c[ 0 ] === 'setTerrain' )[ 1 ] ).toEqual( { source: 'smk-dem', exaggeration: 1.2 } )
        expect( v.map.calls.find( ( c: any ) => c[ 0 ] === 'easeTo' )[ 1 ] ).toEqual( { pitch: 25.5, duration: 0 } )
    } )

    it( 'turns to 60 when the start location has no tilt', () => {
        const v = viewer( { center: [ -126, 56 ], zoom: 5 } )
        v.setMode( '3d' )
        expect( v.map.calls.find( ( c: any ) => c[ 0 ] === 'easeTo' )[ 1 ] ).toEqual( { pitch: 60, duration: 500 } )
    } )

    it( 'lays the map flat again for 2D', () => {
        const v = viewer( { camera } )
        v.setMode( '3d' )
        v.map.calls = []
        v.setMode( '2d' )
        expect( v.mode ).toBe( '2d' )
        expect( v.map.calls ).toEqual( [ [ 'setTerrain', null ], [ 'easeTo', { pitch: 0, bearing: 0, duration: 500 } ] ] )
    } )

    it( 'shows a globe in 3D when viewer.globe is set, and a flat map in 2D', () => {
        const v = viewer( { camera } )
        v.globe = true
        v.setMode( '3d' )
        expect( v.map.calls.find( ( c: any ) => c[ 0 ] === 'setProjection' )[ 1 ] ).toEqual( { type: 'globe' } )
        expect( v.map.classes.has( 'smk-globe' ) ).toBe( true )
        v.map.calls = []
        v.setMode( '2d' )
        expect( v.map.calls.find( ( c: any ) => c[ 0 ] === 'setProjection' )[ 1 ] ).toEqual( { type: 'mercator' } )
        expect( v.map.classes.has( 'smk-globe' ) ).toBe( false )
    } )

    it( 'keeps the flat map in 3D without viewer.globe', () => {
        const v = viewer( { camera } )
        v.setMode( '3d' )
        expect( v.map.calls.some( ( c: any ) => c[ 0 ] === 'setProjection' ) ).toBe( false )
    } )
} )
