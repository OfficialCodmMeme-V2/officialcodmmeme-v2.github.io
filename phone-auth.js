/**
 * Codm Cinema App - Firebase Phone/SMS Authentication (Compat SDK version)
 * Integrates with codmEnsureAuthSdk() and handles reCAPTCHA + OTP verification.
 */

// 1. Send SMS verification code to user's phone number
async function sendPhoneVerificationCode(phoneNumber, recaptchaContainerId) {
    try {
        // Ensure Firebase Auth SDK is loaded
        if (typeof codmEnsureAuthSdk === 'function') {
            await codmEnsureAuthSdk();
        }

        const auth = window.firebase.auth();

        // Initialize reCAPTCHA verifier if not already present
        if (!window.recaptchaVerifier) {
            window.recaptchaVerifier = new window.firebase.auth.RecaptchaVerifier(recaptchaContainerId, {
                'size': 'normal', // Use 'invisible' if you prefer an invisible captcha
                'callback': (response) => {
                    // reCAPTCHA solved, allow sign in
                    console.log("reCAPTCHA verified successfully.");
                },
                'expired-callback': () => {
                    // Response expired, reset recaptcha
                    console.warn("reCAPTCHA expired. Please try again.");
                }
            }, auth);
            
            // Render the reCAPTCHA widget
            await window.recaptchaVerifier.render();
        }

        const appVerifier = window.recaptchaVerifier;

        // Send the SMS code via Firebase Auth
        const confirmationResult = await auth.signInWithPhoneNumber(phoneNumber, appVerifier);
        
        // Save confirmationResult globally so we can verify the code in the next step
        window.confirmationResult = confirmationResult;
        
        console.log("SMS verification code sent successfully to:", phoneNumber);
        return { success: true, message: "Verification code sent via SMS!" };

    } catch (error) {
        console.error("Error sending SMS verification code:", error);
        
        // Reset reCAPTCHA on failure if it exists
        if (window.recaptchaVerifier) {
            try {
                window.recaptchaVerifier.render().then(widgetId => {
                    window.grecaptcha.reset(widgetId);
                });
            } catch (e) {
                // Ignore reset errors if widget isn't fully rendered yet
            }
        }
        
        return { success: false, error: error.message };
    }
}

// 2. Confirm the 6-digit OTP code entered by the user
async function verifyOtpCode(otpCode) {
    try {
        if (!window.confirmationResult) {
            throw new Error("No active phone verification session found. Please request a code first.");
        }

        // Confirm the code with Firebase
        const result = await window.confirmationResult.confirm(otpCode);
        const user = result.user;
        
        console.log("Phone authentication verified successfully! User UID:", user.uid);
        return { success: true, user: user };

    } catch (error) {
        console.error("Invalid OTP verification code:", error);
        return { success: false, error: error.message };
    }
}

window.sendPhoneVerificationCode = sendPhoneVerificationCode;
window.verifyOtpCode = verifyOtpCode;