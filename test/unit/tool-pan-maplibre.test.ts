/**
 * The MapLibre pan tool shows a north arrow, as the esri3d viewer's compass did:
 * it turns with the map, and a click turns the map back to north up.
 */
import { describe, it, expect, beforeAll } from 'vitest'

let SMK: any
let compassStyle: any

beforeAll( async () => {
    ;( window as any ).SMK = { UTIL: {}, TYPE: {}, COMPONENT: {}, MAP: {}, VIEWER: {} }
    ;( window as any ).Vue = { component() {}, filter() {}, nextTick() {}, set() {} }

    await import( '../../src/smk/tool' )
    await import( '../../src/smk/merge-config' )
    await Promise.all( Object.values( import.meta.glob( '../../src/smk/tool/*/tool-*.ts' ) ).map( m => m() ) )
    ;( { compassStyle } = await import( '../../src/smk/viewer-maplibre/tool/pan/tool-pan-maplibre' ) )
    SMK = ( window as any ).SMK
} )

function fakeMap() {
    const on = () => ( { enable() {} } )
    const map: any = {
        bearing:  0,
        handlers: {} as Record<string, Function>,
        eased:    [] as any[],
        dragPan:  on(),
        keyboard: on(),
        getBearing: () => map.bearing,
        on( ev: string, fn: Function ) { map.handlers[ ev ] = fn },
        easeTo( o: any ) { map.eased.push( o ) },
    }
    return map
}

function panTool( config: any ) {
    const map = fakeMap()
    const handlers: Record<string, Function> = {}
    const smk = { $viewer: { map }, on( _id: string, h: any ) { Object.assign( handlers, h ) } }
    const [ tool ] = SMK.TYPE[ 'tool-pan' ]( SMK.TYPE.mergeConfigs( [ { tools: [ config ] } ] ).tools.find( ( t: any ) => t.type === 'pan' ) )
    // Only the viewer's initializers: the base ones need a whole map.
    tool.$moreInitializers.forEach( ( init: Function ) => init.call( tool, smk ) )
    return { tool, map, handlers }
}

describe( 'maplibre pan tool', () => {
    it( 'shows the north arrow, without the esri3d pan / rotate mode buttons', () => {
        const { tool } = panTool( { type: 'pan', enabled: true } )
        expect( tool.control ).toBe( true )
        expect( tool.navMode ).toBeNull()
    } )

    it( 'turns the arrow against the map, so it points north', () => {
        const { tool, map } = panTool( { type: 'pan', enabled: true } )
        expect( tool.compassStyle ).toEqual( { transform: 'rotateZ(0deg)' } )

        map.bearing = 30
        map.handlers.rotate()
        expect( tool.compassStyle ).toEqual( { transform: 'rotateZ(-30deg)' } )
    } )

    it( 'turns the map back to north up on a click', () => {
        const { map, handlers } = panTool( { type: 'pan', enabled: true } )
        handlers[ 'trigger-compass' ]()
        expect( map.eased ).toEqual( [ { bearing: 0 } ] )
    } )

    it( 'shows nothing with control off', () => {
        const { tool, map } = panTool( { type: 'pan', enabled: true, control: false } )
        expect( tool.control ).toBe( false )
        expect( map.handlers.rotate ).toBeUndefined()
    } )

    it( 'writes a north-up arrow when the bearing is 0', () => {
        expect( compassStyle( 0 ) ).toEqual( { transform: 'rotateZ(0deg)' } )
    } )
} )
