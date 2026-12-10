use anchor_lang::prelude::*;

#[error_code]
pub enum EscrowError {
    #[msg("Invalid amount")]
    InvalidAmount,
    #[msg("Invalid maker")]
    InvalidMaker,
    #[msg("Invalid mint")]
    InvalidMint,
    #[msg("Unlock time must be in the future")]
    UnlockInThePast,
    #[msg("Escrow is still locked")]
    StillLocked,
}
