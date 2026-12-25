// Public settings of the app. Everybody can read this file, so only public values go in here.
// The private push key and the database key belong in the secrets of the Supabase function.
window.PARTNER_APP_CONFIG = {
  // The address of the "notice" function. It looks like
  // https://YOUR-PROJECT.supabase.co/functions/v1/notice
  postOffice: "https://reofythyhqsptuuyhoqo.supabase.co/functions/v1/notice",

  // The public half of the push key pair, made with tools/make-push-keys.mjs.
  pushPublicKey: "BN_nLJGgVUOw-2Irb0Aes2WxRxUrvwaGXMxpmIe6o_RRdYEjxmOd-DELukNVoNQP1bD--B1we8oLySgp4F3bej8",
};
