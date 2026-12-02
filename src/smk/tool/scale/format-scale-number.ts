/**
 * A scale or ruler number, with commas: 1 : 10,109,639. The ruler keeps up to one
 * decimal, so the middle of a 1 km ruler reads 0.5, not a rounded 1. SMK 1.0's
 * formatNumber filter added commas; 2.0's gives fixed decimals.
 */
export function formatScaleNumber( value: number, decimals = 1 ): string {
    return Number( value ).toLocaleString( 'en-US', { maximumFractionDigits: decimals } )
}
