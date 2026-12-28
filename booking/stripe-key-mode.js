'use strict';
// Stripe restricted API keys are valid server credentials too. Preserve the
// account-mode separation without requiring an unrestricted secret key.
function stripeKeyMatchesMode(key, livemode) {
 return typeof key==='string' && key===key.trim() && (livemode===true
  ? /^(?:sk|rk)_live_[A-Za-z0-9_]+$/.test(key)
  : livemode===false && /^(?:sk|rk)_test_[A-Za-z0-9_]+$/.test(key));
}
module.exports={stripeKeyMatchesMode};
