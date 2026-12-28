const SITE_VERSION = '2.1.0';
let currentUser = localStorage.getItem('codm_username') || '';
let presenceHeartbeatInterval = null;
let unsubscribeGlobalCommunityChat = null;
let friendPresenceRefreshInterval = null;
let currentActiveChatFriend = null;
let unsubscribeChatListener = null;
let unsubscribeChatRoomListener = null;
let unsubscribeFriendProfileListener = null;
let unsubscribeUserFriendsListener = null;
let unsubscribeGlobalMessageListener = null;
let currentChatRoomId = null;
let typingTimeout = null;
let typingStatusRoomId = null;
let typingStatusUser = null;
let peerConnection = null;
let connectionStatsInterval = null;
let lastInboundVideoStats = null;
let localStream = null;
let currentFacingMode = 'user';
let isSwitchingCamera = false;
let globalUpdateUnsubscribe = null;
let appVersionModalTrigger = null;
let screenStream = null;
let originalVideoTrack = null;
let screenVideoSender = null;
let screenShareConnection = null;
let isScreenSharing = false;
let remoteStream = null;
let pendingRemoteIceCandidates = [];
let activeCallRef = null;
let incomingCallRef = null;
let isAcceptingVideoCall = false;
let incomingVideoCallUnsubscribe = null;
let incomingCallUnsubscribe = null;
let activeCallUnsubscribe = null;
let localIceUnsubscribe = null;
let remoteIceUnsubscribe = null;
const appBaseUrl = new URL('./', window.location.href);
const sourceFolderHosting = appBaseUrl.pathname.replace(/\/+$/, '').endsWith('/src');
const ringtoneFiles = {
    classic: 'ringtone.mp3',
    codm_theme: 'codm_season_theme.mp3',
    codm_nuke: 'tactical_nuke_alarm.mp3',
    codm_kill: 'match_start_chime.mp3'
};
const availableRingtoneKeys = new Set(Object.keys(ringtoneFiles));
let callRingtone = new Audio(getRingtoneUrl(getSavedRingtoneKey()));
callRingtone.loop = true;
const rtcConfig = {
    iceServers: [
        { urls: 'stun:stun.relay.metered.ca:80' },
        { urls: 'stun:stun.l.google.com:19302' }
    ]
};
window.CODM_RTC_CONFIG = rtcConfig;

async function refreshRtcConfig() {
    try {
        const res = await fetch(CALL_PUSH_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ kind: 'turn' })
        });
        if (!res.ok) return;
        const data = await res.json();
        if (data && data.ok && Array.isArray(data.iceServers) && data.iceServers.length) {
            rtcConfig.iceServers = data.iceServers;
            window.CODM_RTC_CONFIG = rtcConfig;
        }
    } catch {
        // Offline or unreachable: keep STUN fallback
    }
}
const notifiedMessageIds = new Set();
let unreadMessageCount = 0;
let callStartTime = null;
let activeCallLog = null;
let callTimeoutTimer = null;
let callHistoryUnsubscribe = null;
let callCanceledToastTimeout = null;
let previewAudioTracker = null;
let previewAudioTimeout = null;
let registeredUsers = [];
let currentUserFriends = [];

if (window.firebase && window.firebase.firestore) {
    try {
        window.firebase.firestore().settings({
            experimentalAutoDetectLongPolling: true,
            merge: true
        });
        console.log('Firestore automatic long-polling detection enabled.');
    } catch (error) {
        console.warn('Firestore transport settings could not be applied:', error);
    }
}

// ==========================================
// CONSOLIDATED CAPACITOR PUSH ENGINE (FOR MIUI 12 / ANDROID 10 & 9)
// ==========================================
// Only on Android: on desktop (Electron) window.Capacitor exists but has no Plugins
if (window.Capacitor && window.Capacitor.Plugins) {
    const PushNotifications = window.Capacitor.Plugins.PushNotifications;
    
    if (PushNotifications && typeof window.Capacitor.getPlatform === 'function' && window.Capacitor.getPlatform() === 'android') {
        PushNotifications.requestPermissions().then((permissionStatus) => {
            if (permissionStatus.receive === 'granted') {
                console.log("Permission granted! Building MIUI Channel...");
                return PushNotifications.createChannel({
                    id: 'codm_cinema_alerts',         
                    name: 'CODM Cinema Alerts',       
                    description: 'New media updates',
                    sound: 'codm_notification',       
                    importance: 4,                    
                    visibility: 1,                    
                    vibration: true
                });
            } else {
                console.warn("Notification permission was denied.");
            }
        })
        .then(() => {
            console.log("SUCCESS: CODM Cinema Alerts Channel Created on MIUI!");
            // Listen BEFORE register(): fires on the first token AND every time Firebase refreshes it
            PushNotifications.addListener('registration', (token) => {
                let cleanToken = typeof token === 'string' ? token : (token.value || JSON.stringify(token));
                console.log("FCM_TOKEN:", cleanToken); // <-- Add this line
                try { localStorage.setItem('codm_fcm_token', cleanToken); } catch (e) { /* ignore */ }
                if (typeof window.__saveFcmToken === 'function') window.__saveFcmToken(); // save right away
            });
            PushNotifications.addListener('registrationError', (error) => {
                console.warn('Push registration error:', error);
            });
            return PushNotifications.register();
        })
        .then(() => {
            PushNotifications.addListener('pushNotificationReceived', (notification) => {
                const data = notification.data || {};

                // 1. Admin alerts
                if (data.type === 'admin_alert' && window.CodmOverlay && window.CodmOverlay.available) {
                    window.CodmOverlay.alert(data.title || notification.title, data.body || notification.body);
                    return;
                }

                // 2. Call pushes: with the app open, the Firestore listener already shows the call banner
                if (data.type === 'incoming_call' || data.type === 'call_ended' || data.type === 'call' || data.type === 'dm' || data.callId) {
                    return;
                }

                // 3. Everything else
                alert('New Notification: ' + notification.title + '\n' + notification.body);
            });
        })
        .catch((error) => {
            console.error("FCM Channel Setup Engine Failed:", error);
        });
    }
}

// Global App State
const translations = {
    en: {
        home: 'Home',
        homeFeed: 'Home Feed',
        videos: 'Videos',
        profile: 'Profile',
        settings: 'Settings',
        messages: 'Messages',
        credits: 'Credits',
        terms: 'Terms',
        guidelines: 'Guidelines',
        guidelinesTitle: '🤝 COMMUNITY GUIDELINES',
        contact: 'Contact',
        admin: 'Admin',
        welcomeTicker: 'Welcome to CodmCinema! Enjoy streaming your favorite content.',
        welcomeTitle: 'Welcome to CodmCinema',
        signInIntro: 'Sign in to explore exclusive content and streams.',
        enterUsername: 'Enter your username',
        login: 'Log In / Sign Up',
        verificationCode: 'Verification Code',
        verificationIntro: 'Enter the code sent to your mobile phone via SMS.',
        enterCode: 'Enter 6-digit code',
        verifyCode: 'Verify Code',
        hello: 'Hello,',
        homeTicker: 'Check out the latest featured clips and community highlights!',
        latestChangelog: '📢 Latest App Changelog',
        noChangelog: 'No changelog posted yet. Stay tuned!',
        connectSocials: 'Connect & Socials',
        videoGallery: '🎬 My Video Gallery & Playlist',
        videoIntro: 'Enjoy watching my latest edits and shorts right here in the app:',
        findAndAdd: 'Find & Add Friends',
        searchPlaceholder: 'Search username to add...',
        yourFriends: 'Your Friends Chat',
        chatWith: 'Chat with',
        back: '← Back',
        typeMessage: 'Type a message...',
        send: 'Send',
        loadingFriends: 'Loading friends...',
        usersUnavailable: 'User list is unavailable right now.',
        usersLoadFailed: 'Could not load users.',
        friendsLoadFailed: 'Could not load friends.',
        noFriends: 'No friends added yet. Search for an account above to add one.',
        offline: 'Offline',
        messageAction: 'Message →',
        noUsers: 'No users found.',
        added: 'Added',
        addFriend: 'Add Friend',
        loadingMessages: 'Loading messages...',
        chatUnavailable: 'Chat is unavailable right now.',
        typingSuffix: ' is typing...',
        noMessages: 'No messages yet. Say hello!',
        unknownUser: 'Unknown',
        callReady: 'Ready to start a video call.',
        startVideoCall: 'Video Call',
        acceptCall: 'Accept',
        declineCall: 'Decline',
        endCall: 'End Call',
        incomingCall: 'Incoming video call from',
        calling: 'Calling',
        connectingCall: 'Connecting video call...',
        callConnected: 'Video call connected.',
        callEnded: 'Video call ended.',
        callDeclined: 'Video call declined.',
        callFailed: 'Video call failed.',
        cameraPermissionError: 'Could not start the camera. Check camera and microphone permissions, hardware availability, and use a secure HTTPS connection.',
        cameraUnsupported: 'Video calls are not supported by this browser.',
        userProfile: 'User Profile',
        currentUser: 'Current User:',
        changeUsername: 'Change Profile Username:',
        enterNewUsername: 'Enter new username...',
        updateUsername: 'Update Username',
        uploadProfilePhoto: 'Upload Profile Photo:',
        uploadPhoto: 'Upload Photo',
        settingsTitle: 'Settings',
        languageLabel: '🌐 Language:',
        profileStatus: 'Profile Status',
        online: 'Online',
        sleep: 'Sleep',
        doNotDisturb: 'Do Not Disturb',
        darkModeActive: 'Dark Mode Active',
        ramSaver: 'RAM Saver Optimizer',
        deleteAccountData: 'Delete Account Data',
        logOut: 'Log Out',
        appCredits: '🏆 App Credits',
        leadDeveloper: 'Lead Developer / Owner:',
        platform: 'Platform:',
        creditsQuote: '“Engineered for the elite community. Standby for future updates!”',
        legalNotices: '⚖️ Legal Notices',
        copyrightNotice: '© 2026 CodmCinema. All rights reserved.',
        creditsRights: 'This application and its original content, features, and source code are the exclusive property of the owner and are protected by international intellectual property laws. Unauthorized copying, modification, or distribution is strictly prohibited.',
        disclaimer: 'Disclaimer:',
        creditsDisclaimer: 'This application is an independent community project. It is not affiliated with, authorized, sponsored, or endorsed by Activision Publishing, Inc., Call of Duty, or any of their associated entities.',
        termsTitle: '📜 TERMS OF USE',
        lastUpdated: 'Last Updated:',
        termsUpdatedDate: 'August 29, 2026',
        termsOwnershipTitle: '1. OWNERSHIP AND INTELLECTUAL PROPERTY',
        termsDisclaimerTitle: '2. IMPORTANT ACTIVISION & CODM DISCLAIMER',
        termsConductTitle: '3. USER CONDUCT AND PROHIBITED ACTIONS',
        termsLiabilityTitle: '4. LIMITATION OF LIABILITY',
        termsTerminationTitle: '5. TERMINATION',
        termsContactTitle: '6. CONTACT AND ENFORCEMENT',
        termsIntro: 'Welcome to CodmCinema Mobile (operated via the Codm Official-V2 Network). Please read these Terms of Use ("Terms") carefully before using our application. By accessing or using the app, you agree to be bound by these Terms. If you do not agree, do not use the app.',
        proprietaryRights: 'Proprietary Rights:',
        proprietaryRightsText: 'The application, including its source code, design, graphics, user interface, features, and the tagline "Engineered for the elite community," is the exclusive intellectual property of the Lead Developer/Owner (Steven) and CodmCinema.',
        protection: 'Protection:',
        protectionText: 'This platform is protected by international copyright, trademark, and intellectual property laws.',
        noCloning: 'No Stealing or Cloning:',
        noCloningText: 'You are granted a limited, personal, non-exclusive, and non-transferable license to use this app. You expressly agree not to copy, clone, redistribute, decompile, reverse engineer, or modify any part of this application or its network features without prior written consent from Steven.',
        independentProject: 'Independent Project:',
        independentProjectText: 'CodmCinema Mobile is a strictly independent, fan-made community platform.',
        noAffiliation: 'No Affiliation:',
        noAffiliationText: 'This app is not affiliated with, authorized, sponsored, endorsed, or maintained by Activision Publishing, Inc., Tencent Games, Call of Duty, Call of Duty: Mobile, or any of their associated entities.',
        trademarks: 'Trademarks:',
        trademarksText: '"Call of Duty," "CODM," and all related names, logos, and assets are registered trademarks of Activision Publishing, Inc. Their use within this app is strictly for identification and community purposes under fair use, with no intent to infringe upon or claim ownership of Activision’s property.',
        conductIntro: 'By using the Codm Official-V2 Network, you agree that you will not:',
        conductIllegal: '• Use the app for any illegal or unauthorized purposes.',
        conductSecurity: '• Attempt to bypass, disrupt, or exploit the app’s network security or servers.',
        conductScrape: '• Use automated bots, scrapers, or tools to harvest data from the platform.',
        conductImpersonate: '• Impersonate staff, developers, or other players.',
        asIs: '"As-Is" Basis:',
        asIsText: 'This app and network are provided on an "as-is" and "as-available" basis. Steven and the development team make no guarantees that the platform will remain uninterrupted, error-free, or compatible with future game updates.',
        noDamages: 'No Damages:',
        noDamagesText: 'In no event shall the app owner or developers be liable for any direct, indirect, incidental, or consequential damages resulting from your use or inability to use the application.',
        accountRevocation: 'Account Revocation:',
        accountRevocationText: 'We reserve the right, without notice and at our sole discretion, to terminate your license to use this app and block your access to the Codm Official-V2 Network if you violate any part of these Terms.',
        termsContactText: 'For questions regarding these Terms or to request permission for asset use, contact the Lead Developer (Steven) directly through the official community support channels.',
        contactUs: '📬 Contact Us',
        contactIntro: 'Have questions, feedback, or need support? Reach out directly to Lead Developer Steven:',
        yourName: 'Your Name',
        yourEmail: 'Your Email',
        typeMessageHere: 'Type your message here...',
        sendMessage: 'Send Message',
        adminPanel: '🛡️ Admin Control Panel',
        adminTools: 'Exclusive tools for Steven:',
        contactMessages: 'Contact Us Messages',
        changelogEditor: 'Changelog Editor',
        checkForUpdates: 'Check for Updates',
        myVideosManager: 'My Videos Manager'
    },
    es: {
        home: 'Inicio',
        homeFeed: 'Feed de Inicio',
        videos: 'Videos',
        profile: 'Perfil',
        settings: 'Ajustes',
        messages: 'Mensajes',
        credits: 'Créditos',
        terms: 'Términos',
        guidelines: 'Normas',
        guidelinesTitle: '🤝 NORMAS DE LA COMUNIDAD',
        contact: 'Contacto',
        admin: 'Administración',
        welcomeTicker: '¡Bienvenido a CodmCinema! Disfruta de tu contenido favorito.',
        welcomeTitle: 'Bienvenido a CodmCinema',
        signInIntro: 'Inicia sesión para explorar contenido y transmisiones exclusivas.',
        enterUsername: 'Ingresa tu nombre de usuario',
        login: 'Iniciar sesión / Registrarse',
        verificationCode: 'Código de verificación',
        verificationIntro: 'Ingresa el código enviado a tu teléfono móvil por SMS.',
        enterCode: 'Ingresa el código de 6 dígitos',
        verifyCode: 'Verificar código',
        hello: '¡Hola,',
        homeTicker: '¡Mira los clips destacados y las novedades de la comunidad!',
        latestChangelog: '📢 Últimas novedades de la aplicación',
        noChangelog: 'Aún no hay novedades. ¡Vuelve pronto!',
        connectSocials: 'Conéctate y redes sociales',
        videoGallery: '🎬 Mi galería de videos y lista de reproducción',
        videoIntro: 'Disfruta aquí en la aplicación de mis últimas ediciones y videos cortos:',
        findAndAdd: 'Buscar y Agregar Amigos',
        searchPlaceholder: 'Buscar nombre de usuario...',
        yourFriends: 'Tus Amigos',
        chatWith: 'Chatear con',
        back: '← Volver',
        typeMessage: 'Escribe un mensaje...',
        send: 'Enviar',
        loadingFriends: 'Cargando amigos...',
        usersUnavailable: 'La lista de usuarios no está disponible en este momento.',
        usersLoadFailed: 'No se pudieron cargar los usuarios.',
        friendsLoadFailed: 'No se pudieron cargar los amigos.',
        noFriends: 'Aún no has agregado amigos. Busca una cuenta arriba para agregarla.',
        offline: 'Desconectado',
        messageAction: 'Mensaje →',
        noUsers: 'No se encontraron usuarios.',
        added: 'Agregado',
        addFriend: 'Agregar amigo',
        loadingMessages: 'Cargando mensajes...',
        chatUnavailable: 'El chat no está disponible en este momento.',
        typingSuffix: ' está escribiendo...',
        noMessages: 'Aún no hay mensajes. ¡Saluda!',
        unknownUser: 'Desconocido',
        callReady: 'Listo para iniciar una videollamada.',
        startVideoCall: 'Videollamada',
        acceptCall: 'Aceptar',
        declineCall: 'Rechazar',
        endCall: 'Finalizar llamada',
        incomingCall: 'Videollamada entrante de',
        calling: 'Llamando a',
        connectingCall: 'Conectando la videollamada...',
        callConnected: 'Videollamada conectada.',
        callEnded: 'Videollamada finalizada.',
        callDeclined: 'Videollamada rechazada.',
        callFailed: 'La videollamada falló.',
        cameraPermissionError: 'No se pudo iniciar la cámara. Comprueba los permisos de cámara y micrófono, el hardware disponible y usa una conexión HTTPS segura.',
        cameraUnsupported: 'Este navegador no admite videollamadas.',
        userProfile: 'Perfil de usuario',
        currentUser: 'Usuario actual:',
        changeUsername: 'Cambiar nombre de usuario:',
        enterNewUsername: 'Ingresa un nuevo nombre de usuario...',
        updateUsername: 'Actualizar nombre de usuario',
        uploadProfilePhoto: 'Subir foto de perfil:',
        uploadPhoto: 'Subir foto',
        settingsTitle: 'Ajustes',
        languageLabel: '🌐 Idioma:',
        profileStatus: 'Estado del perfil',
        online: 'En línea',
        sleep: 'Ausente',
        doNotDisturb: 'No molestar',
        darkModeActive: 'Modo oscuro activado',
        ramSaver: 'Optimizador de memoria',
        deleteAccountData: 'Eliminar datos de la cuenta',
        logOut: 'Cerrar sesión',
        appCredits: '🏆 Créditos de la aplicación',
        leadDeveloper: 'Desarrollador principal / Propietario:',
        platform: 'Plataforma:',
        creditsQuote: '“Creado para una comunidad de élite. ¡Prepárate para futuras actualizaciones!”',
        legalNotices: '⚖️ Avisos legales',
        copyrightNotice: '© 2026 CodmCinema. Todos los derechos reservados.',
        creditsRights: 'Esta aplicación y su contenido, funciones y código fuente originales son propiedad exclusiva del propietario y están protegidos por las leyes internacionales de propiedad intelectual. Se prohíbe estrictamente la copia, modificación o distribución no autorizada.',
        disclaimer: 'Aviso:',
        creditsDisclaimer: 'Esta aplicación es un proyecto comunitario independiente. No está afiliada, autorizada, patrocinada ni respaldada por Activision Publishing, Inc., Call of Duty ni sus entidades relacionadas.',
        termsTitle: '📜 TÉRMINOS DE USO',
        lastUpdated: 'Última actualización:',
        termsUpdatedDate: '29 de agosto de 2026',
        termsOwnershipTitle: '1. PROPIEDAD Y PROPIEDAD INTELECTUAL',
        termsDisclaimerTitle: '2. AVISO IMPORTANTE SOBRE ACTIVISION Y CODM',
        termsConductTitle: '3. CONDUCTA DEL USUARIO Y ACCIONES PROHIBIDAS',
        termsLiabilityTitle: '4. LIMITACIÓN DE RESPONSABILIDAD',
        termsTerminationTitle: '5. TERMINACIÓN',
        termsContactTitle: '6. CONTACTO Y CUMPLIMIENTO',
        termsIntro: 'Te damos la bienvenida a CodmCinema Mobile (operado a través de Codm Official-V2 Network). Lee atentamente estos Términos de uso ("Términos") antes de usar la aplicación. Al acceder o usarla, aceptas cumplir estos Términos. Si no estás de acuerdo, no uses la aplicación.',
        proprietaryRights: 'Derechos de propiedad:',
        proprietaryRightsText: 'La aplicación, incluidos su código fuente, diseño, gráficos, interfaz, funciones y el lema "Creado para una comunidad de élite", es propiedad intelectual exclusiva del desarrollador/propietario principal (Steven) y CodmCinema.',
        protection: 'Protección:',
        protectionText: 'Esta plataforma está protegida por las leyes internacionales de derechos de autor, marcas registradas y propiedad intelectual.',
        noCloning: 'Prohibido copiar o clonar:',
        noCloningText: 'Se te concede una licencia limitada, personal, no exclusiva e intransferible para usar esta aplicación. Aceptas expresamente no copiar, clonar, redistribuir, descompilar, aplicar ingeniería inversa ni modificar ninguna parte de la aplicación o sus funciones de red sin el consentimiento previo por escrito de Steven.',
        independentProject: 'Proyecto independiente:',
        independentProjectText: 'CodmCinema Mobile es una plataforma comunitaria independiente creada por fans.',
        noAffiliation: 'Sin afiliación:',
        noAffiliationText: 'Esta aplicación no está afiliada, autorizada, patrocinada, respaldada ni mantenida por Activision Publishing, Inc., Tencent Games, Call of Duty, Call of Duty: Mobile ni ninguna de sus entidades relacionadas.',
        trademarks: 'Marcas registradas:',
        trademarksText: '"Call of Duty", "CODM" y todos los nombres, logotipos y recursos relacionados son marcas registradas de Activision Publishing, Inc. Se usan únicamente con fines de identificación y comunitarios conforme al uso legítimo, sin intención de infringir ni reclamar la propiedad de Activision.',
        conductIntro: 'Al usar Codm Official-V2 Network, aceptas no:',
        conductIllegal: '• Usar la aplicación con fines ilegales o no autorizados.',
        conductSecurity: '• Intentar eludir, interrumpir o explotar la seguridad de red o los servidores de la aplicación.',
        conductScrape: '• Usar bots, herramientas de extracción u otros medios automatizados para recopilar datos de la plataforma.',
        conductImpersonate: '• Suplantar al personal, desarrolladores u otros jugadores.',
        asIs: 'En el estado actual:',
        asIsText: 'Esta aplicación y su red se ofrecen "tal cual" y "según disponibilidad". Steven y el equipo de desarrollo no garantizan que la plataforma funcione sin interrupciones o errores ni que sea compatible con futuras actualizaciones del juego.',
        noDamages: 'Exención de daños:',
        noDamagesText: 'En ningún caso el propietario o los desarrolladores serán responsables de daños directos, indirectos, incidentales o consecuentes derivados del uso o la imposibilidad de usar la aplicación.',
        accountRevocation: 'Revocación de cuenta:',
        accountRevocationText: 'Nos reservamos el derecho, sin previo aviso y a nuestra discreción, de terminar tu licencia de uso y bloquear tu acceso a Codm Official-V2 Network si incumples cualquiera de estos Términos.',
        termsContactText: 'Si tienes preguntas sobre estos Términos o deseas solicitar permiso para usar recursos, comunícate con el desarrollador principal (Steven) mediante los canales oficiales de la comunidad.',
        contactUs: '📬 Contáctanos',
        contactIntro: '¿Tienes preguntas, comentarios o necesitas ayuda? Comunícate directamente con Steven, desarrollador principal:',
        yourName: 'Tu nombre',
        yourEmail: 'Tu correo electrónico',
        typeMessageHere: 'Escribe tu mensaje aquí...',
        sendMessage: 'Enviar mensaje',
        adminPanel: '🛡️ Panel de administración',
        adminTools: 'Herramientas exclusivas para Steven:',
        contactMessages: 'Mensajes de contacto',
        changelogEditor: 'Editor de novedades',
        checkForUpdates: 'Buscar actualizaciones',
        myVideosManager: 'Administrador de mis videos'
    },
    tl: {
        home: 'Tahanan',
        homeFeed: 'Feed sa Tahanan',
        videos: 'Mga Video',
        profile: 'Profil',
        settings: 'Mga Setting',
        messages: 'Mensahe',
        credits: 'Mga Kredito',
        terms: 'Mga Tuntunin',
        guidelines: 'Mga Patakaran',
        guidelinesTitle: '🤝 MGA PATAKARAN NG KOMUNIDAD',
        contact: 'Makipag-ugnayan',
        admin: 'Admin',
        welcomeTicker: 'Maligayang pagdating sa CodmCinema! Panoorin ang paborito mong nilalaman.',
        welcomeTitle: 'Maligayang pagdating sa CodmCinema',
        signInIntro: 'Mag-sign in para tuklasin ang eksklusibong nilalaman at mga stream.',
        enterUsername: 'Ilagay ang iyong username',
        login: 'Mag-log in / Mag-sign up',
        verificationCode: 'Code ng beripikasyon',
        verificationIntro: 'Ilagay ang code na ipinadala sa iyong mobile phone via SMS.',
        enterCode: 'Ilagay ang 6-na-digit na code',
        verifyCode: 'I-verify ang code',
        hello: 'Kumusta,',
        homeTicker: 'Tingnan ang mga tampok na clip at balita mula sa komunidad!',
        latestChangelog: '📢 Pinakabagong mga pagbabago sa app',
        noChangelog: 'Wala pang inilalathalang pagbabago. Abangan!',
        connectSocials: 'Kumonekta at social media',
        videoGallery: '🎬 Aking gallery ng video at playlist',
        videoIntro: 'Panoorin dito sa app ang mga pinakabago kong edit at maiikling video:',
        findAndAdd: 'Maghanap at Magdagdag ng Kaibigan',
        searchPlaceholder: 'Maghanap ng username...',
        yourFriends: 'Chat ng iyong mga Kaibigan',
        chatWith: 'Makipag-chat kay',
        back: '← Bumalik',
        typeMessage: 'Mag-type ng mensahe...',
        send: 'Ipadala',
        loadingFriends: 'Naglo-load ng mga kaibigan...',
        usersUnavailable: 'Hindi available ang listahan ng mga user ngayon.',
        usersLoadFailed: 'Hindi ma-load ang mga user.',
        friendsLoadFailed: 'Hindi ma-load ang mga kaibigan.',
        noFriends: 'Wala ka pang naidaragdag na kaibigan. Maghanap ng account sa itaas.',
        offline: 'Offline',
        messageAction: 'Mensahe →',
        noUsers: 'Walang nahanap na user.',
        added: 'Naidagdag na',
        addFriend: 'Magdagdag ng kaibigan',
        loadingMessages: 'Naglo-load ng mga mensahe...',
        chatUnavailable: 'Hindi available ang chat ngayon.',
        typingSuffix: ' ay nagta-type...',
        noMessages: 'Wala pang mensahe. Batiin sila!',
        unknownUser: 'Hindi kilala',
        callReady: 'Handa nang magsimula ng video call.',
        startVideoCall: 'Video Call',
        acceptCall: 'Sagutin',
        declineCall: 'Tanggihan',
        endCall: 'Tapusin ang tawag',
        incomingCall: 'May paparating na video call mula kay',
        calling: 'Tinatawagan si',
        connectingCall: 'Kinokonekta ang video call...',
        callConnected: 'Nakakonekta ang video call.',
        callEnded: 'Natapos ang video call.',
        callDeclined: 'Tinanggihan ang video call.',
        callFailed: 'Hindi natuloy ang video call.',
        cameraPermissionError: 'Hindi masimulan ang camera. Tingnan ang pahintulot sa camera at mikropono, hardware, at gumamit ng ligtas na HTTPS na koneksyon.',
        cameraUnsupported: 'Hindi sinusuportahan ng browser na ito ang mga video call.',
        userProfile: 'Profile ng user',
        currentUser: 'Kasalukuyang user:',
        changeUsername: 'Palitan ang username ng profile:',
        enterNewUsername: 'Ilagay ang bagong username...',
        updateUsername: 'I-update ang username',
        uploadProfilePhoto: 'Mag-upload ng larawan sa profile:',
        uploadPhoto: 'Mag-upload ng larawan',
        settingsTitle: 'Mga Setting',
        languageLabel: '🌐 Wika:',
        profileStatus: 'Status ng profile',
        online: 'Online',
        sleep: 'Pahinga',
        doNotDisturb: 'Huwag istorbohin',
        darkModeActive: 'Naka-on ang dark mode',
        ramSaver: 'Optimizer ng RAM',
        deleteAccountData: 'Burahin ang data ng account',
        logOut: 'Mag-log out',
        appCredits: '🏆 Mga kredito ng app',
        leadDeveloper: 'Pangunahing developer / May-ari:',
        platform: 'Platform:',
        creditsQuote: '“Ginawa para sa piling komunidad. Abangan ang mga susunod na update!”',
        legalNotices: '⚖️ Mga legal na abiso',
        copyrightNotice: '© 2026 CodmCinema. Nakalaan ang lahat ng karapatan.',
        creditsRights: 'Ang app na ito at ang orihinal nitong nilalaman, mga feature, at source code ay eksklusibong pag-aari ng may-ari at protektado ng mga internasyonal na batas sa intellectual property. Mahigpit na ipinagbabawal ang hindi awtorisadong pagkopya, pagbabago, o pamamahagi.',
        disclaimer: 'Pagtatanggi:',
        creditsDisclaimer: 'Isa itong independiyenteng proyektong pangkomunidad. Hindi ito kaanib, awtorisado, itinataguyod, o ineendorso ng Activision Publishing, Inc., Call of Duty, o ng mga kaugnay nitong entidad.',
        termsTitle: '📜 MGA TUNTUNIN SA PAGGAMIT',
        lastUpdated: 'Huling na-update:',
        termsUpdatedDate: 'Agosto 29, 2026',
        termsOwnershipTitle: '1. PAGMAMAY-ARI AT INTELLECTUAL PROPERTY',
        termsDisclaimerTitle: '2. MAHALAGANG PAHAYAG TUNGKOL SA ACTIVISION AT CODM',
        termsConductTitle: '3. PAG-UUGALI NG USER AT MGA IPINAGBABAWAL NA GAWAIN',
        termsLiabilityTitle: '4. LIMITASYON NG PANANAGUTAN',
        termsTerminationTitle: '5. PAGWAWAKAS',
        termsContactTitle: '6. PAKIKIPAG-UGNAYAN AT PAGPAPATUPAD',
        termsIntro: 'Maligayang pagdating sa CodmCinema Mobile (pinapatakbo sa pamamagitan ng Codm Official-V2 Network). Basahing mabuti ang Mga Tuntunin sa Paggamit ("Mga Tuntunin") bago gamitin ang app. Sa pag-access o paggamit nito, sumasang-ayon kang sumunod sa Mga Tuntuning ito. Kung hindi ka sumasang-ayon, huwag gamitin ang app.',
        proprietaryRights: 'Mga karapatan sa pagmamay-ari:',
        proprietaryRightsText: 'Ang app, kabilang ang source code, disenyo, graphics, interface, mga feature, at tagline na "Ginawa para sa piling komunidad," ay eksklusibong intellectual property ng pangunahing developer/may-ari (Steven) at CodmCinema.',
        protection: 'Proteksyon:',
        protectionText: 'Protektado ang platform na ito ng mga internasyonal na batas sa copyright, trademark, at intellectual property.',
        noCloning: 'Bawal ang pagkopya o pag-clone:',
        noCloningText: 'Binibigyan ka ng limitado, personal, hindi eksklusibo, at hindi maililipat na lisensya para gamitin ang app na ito. Tahasan kang sumasang-ayon na huwag kopyahin, i-clone, ipamahagi muli, i-decompile, baligtarin ang disenyo, o baguhin ang anumang bahagi ng app o mga network feature nito nang walang paunang nakasulat na pahintulot ni Steven.',
        independentProject: 'Independiyenteng proyekto:',
        independentProjectText: 'Ang CodmCinema Mobile ay isang hiwalay na platform ng komunidad na ginawa ng mga tagahanga.',
        noAffiliation: 'Walang kaugnayan:',
        noAffiliationText: 'Hindi kaanib, awtorisado, itinataguyod, ineendorso, o pinamamahalaan ang app na ito ng Activision Publishing, Inc., Tencent Games, Call of Duty, Call of Duty: Mobile, o mga kaugnay nitong entidad.',
        trademarks: 'Mga trademark:',
        trademarksText: 'Mga rehistradong trademark ng Activision Publishing, Inc. ang "Call of Duty," "CODM," at mga kaugnay na pangalan, logo, at asset. Ginagamit lamang ang mga ito para sa pagkakakilanlan at layuning pangkomunidad alinsunod sa patas na paggamit, nang walang layuning lumabag o angkinin ang pag-aari ng Activision.',
        conductIntro: 'Sa paggamit ng Codm Official-V2 Network, sumasang-ayon kang hindi:',
        conductIllegal: '• Gamitin ang app para sa ilegal o hindi awtorisadong layunin.',
        conductSecurity: '• Subukang lampasan, gambalain, o pagsamantalahan ang seguridad ng network o mga server ng app.',
        conductScrape: '• Gumamit ng mga bot o awtomatikong tool upang kumuha ng data mula sa platform.',
        conductImpersonate: '• Magpanggap na kawani, developer, o ibang manlalaro.',
        asIs: 'Ibinibigay ayon sa kasalukuyang kalagayan:',
        asIsText: 'Ibinibigay ang app na ito nang "as-is" at "as-available." Walang garantiya sina Steven at ang development team na palaging walang aberya o error ang platform o tugma ito sa mga susunod na update ng laro.',
        noDamages: 'Walang pananagutan sa pinsala:',
        noDamagesText: 'Hindi mananagot ang may-ari o mga developer sa direkta, di-direkta, di-sinasadya, o kasunod na pinsalang dulot ng paggamit o kawalan ng kakayahang gamitin ang app.',
        accountRevocation: 'Pagbawi ng account:',
        accountRevocationText: 'Maaari naming wakasan ang lisensya mo at harangin ang access mo sa Codm Official-V2 Network nang walang abiso at ayon sa aming pagpapasya kung lalabag ka sa alinman sa Mga Tuntuning ito.',
        termsContactText: 'Para sa mga tanong tungkol sa Mga Tuntuning ito o pahintulot sa paggamit ng mga asset, direktang makipag-ugnayan sa pangunahing developer (Steven) sa mga opisyal na channel ng komunidad.',
        contactUs: '📬 Makipag-ugnayan sa amin',
        contactIntro: 'May tanong, puna, o kailangan ng tulong? Direktang makipag-ugnayan kay Steven, ang pangunahing developer:',
        yourName: 'Iyong pangalan',
        yourEmail: 'Iyong email',
        typeMessageHere: 'I-type ang iyong mensahe rito...',
        sendMessage: 'Ipadala ang mensahe',
        adminPanel: '🛡️ Admin Control Panel',
        adminTools: 'Mga eksklusibong tool para kay Steven:',
        contactMessages: 'Mga mensahe sa pakikipag-ugnayan',
        changelogEditor: 'Editor ng mga pagbabago',
        checkForUpdates: 'Tingnan ang mga Update',
        myVideosManager: 'Tagapamahala ng aking mga video'
    }
};

function getCurrentTranslation(key) {
    const language = localStorage.getItem('codmCinemaLang') || 'en';
    return translations[language]?.[key] || translations.en[key] || key;
}

window.addEventListener('beforeunload', () => {
    if (activeCallRef) endVideoCall();
    if (localStream) localStream.getTracks().forEach((track) => track.stop());
    const username = localStorage.getItem('codm_username') || currentUser;
    if (!username || !window.firebase || !window.firebase.firestore || window.__codmKicked) return;

    window.firebase.firestore().collection('users').doc(username).set({
        status: 'offline',
        lastActive: window.firebase.firestore.FieldValue.serverTimestamp()
    }, { merge: true }).catch((error) => {
        console.error('Could not set user status to offline:', error);
    });
});

window.addEventListener('DOMContentLoaded', () => {
    console.log("CodmCinema Active Engine Bound.");
    loadSavedProfileData();
    initializeRingtoneSelector();

    const languageSelector = document.getElementById('languageSelector');
    if (languageSelector) {
        const savedLanguage = localStorage.getItem('codmCinemaLang') || localStorage.getItem('codm_language') || 'en';
        languageSelector.value = translations[savedLanguage] ? savedLanguage : 'en';
        changeLanguage(languageSelector.value);
    }

    let splash = document.getElementById('splashScreen');
    if (splash) {
        setTimeout(() => {
            splash.style.opacity = '0';
            splash.style.transition = 'opacity 0.4s ease';
            setTimeout(() => {
                splash.style.display = 'none';
            }, 400);
        }, 800);
    }

    const loginBtn = document.getElementById('loginBtn');
    if (loginBtn) {
        loginBtn.addEventListener('click', (event) => {
            event.preventDefault(); 
            event.stopPropagation();
            handleLogin(event);
        });
    }

    const uploadBtn = document.getElementById('uploadShareBtn');
    if (uploadBtn) {
        uploadBtn.addEventListener('click', uploadGlobalVideo);
    }
    loadGlobalVideos();
    initGlobalCommunityChat();
    refreshRtcConfig();

    const verifyBtn = document.getElementById('verifyBtn');
    if (verifyBtn) {
        verifyBtn.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            handleVerifyOTP(event);
        });
    }

    const acceptVideoCallBtn = document.getElementById('acceptVideoCallBtn');
    if (acceptVideoCallBtn) {
        acceptVideoCallBtn.addEventListener('click', handleAcceptVideoCallClick);
    }

    const declineVideoCallBtn = document.getElementById('declineVideoCallBtn');
    if (declineVideoCallBtn) {
        declineVideoCallBtn.addEventListener('click', declineIncomingCall);
    }

    const toggleMicBtn = document.getElementById('toggleMicBtn');
    if (toggleMicBtn) {
        toggleMicBtn.addEventListener('click', () => toggleLocalMedia('audio', toggleMicBtn, 'Mute Mic', 'Muted'));
    }

    const toggleCamBtn = document.getElementById('toggleCamBtn');
    if (toggleCamBtn) {
        toggleCamBtn.addEventListener('click', () => toggleLocalMedia('video', toggleCamBtn, 'Camera On', 'Camera Off'));
    }

    const flipCameraBtn = document.getElementById('flipCameraBtn');
    if (flipCameraBtn) {
        flipCameraBtn.addEventListener('click', switchCameraLens);
    }

    const toggleScreenShareBtn = document.getElementById('toggleScreenShareBtn');
    if (toggleScreenShareBtn) {
        toggleScreenShareBtn.addEventListener('click', () => toggleScreenShare());
    }

    const captureScreenshotBtn = document.getElementById('captureScreenshotBtn');
    if (captureScreenshotBtn) {
        captureScreenshotBtn.addEventListener('click', captureRemoteVideoSnapshot);
    }

    const saveAppVersionBtn = document.getElementById('saveChangelogBtn');
    if (saveAppVersionBtn) {
        saveAppVersionBtn.addEventListener('click', publishAppVersionUpdate);
    }

    const messageInput = document.getElementById('messageInput') || document.getElementById('chatMessageInput');
    if (messageInput) {
        messageInput.addEventListener('focus', clearUnreadMessageCount);
        messageInput.addEventListener('input', () => {
            const roomId = currentChatRoomId;
            const typingUser = localStorage.getItem('codm_username') || currentUser;
            if (!roomId || !typingUser || !window.firebase || !window.firebase.firestore) return;

            clearTimeout(typingTimeout);
            if (typingStatusRoomId !== roomId || typingStatusUser !== typingUser) {
                typingStatusRoomId = roomId;
                typingStatusUser = typingUser;
                window.firebase.firestore().collection('chats').doc(roomId).set({
                    typingUser: typingUser,
                    isTyping: true
                }, { merge: true }).catch((error) => {
                    if (typingStatusRoomId === roomId && typingStatusUser === typingUser) {
                        typingStatusRoomId = null;
                        typingStatusUser = null;
                    }
                    console.error('Could not update typing status:', error);
                });
            }

            typingTimeout = setTimeout(() => {
                if (currentChatRoomId === roomId) clearChatTyping(roomId, typingUser);
            }, 2000);
        });
    }

    if (currentUser) {
        resumeSession();
    }

    let hasSeenNotification = localStorage.getItem('seen_notice_' + SITE_VERSION);
    if (!hasSeenNotification) {
        fetch('notification.json')
            .then(response => {
                if (!response.ok) {
                    throw new Error('Notification request failed with status ' + response.status);
                }
                return response.json();
            })
            .then(data => {
                setTimeout(() => {
                    showAppNotification(data.title, data.message, data.updateUrl);
                }, 1000);
            })
            .catch(error => {
                console.log('Could not load notification.json:', error);
            });
    }
});

// ==========================================
// REAL-TIME FRIEND MESSAGING SYSTEM (FIRESTORE)
// ==========================================
function loadFriendsList() {
    const container = document.getElementById('friendsListContainer');
    if (!container) return;

    if (unsubscribeFriendProfileListener) {
        unsubscribeFriendProfileListener();
        unsubscribeFriendProfileListener = null;
    }
    if (unsubscribeUserFriendsListener) {
        unsubscribeUserFriendsListener();
        unsubscribeUserFriendsListener = null;
    }

    const loggedInUser = localStorage.getItem('codm_username') || currentUser;
    if (!window.firebase || !window.firebase.firestore) {
        const unavailableMessage = document.createElement('p');
        unavailableMessage.dataset.i18n = 'usersUnavailable';
        unavailableMessage.textContent = getCurrentTranslation('usersUnavailable');
        container.replaceChildren(unavailableMessage);
        return;
    }

    if (friendPresenceRefreshInterval !== null) {
        clearInterval(friendPresenceRefreshInterval);
    }
    friendPresenceRefreshInterval = setInterval(() => {
        renderFriendsList(loggedInUser);
    }, 10000);

    const loadingMessage = document.createElement('p');
    loadingMessage.dataset.i18n = 'loadingFriends';
    loadingMessage.textContent = getCurrentTranslation('loadingFriends');
    loadingMessage.style.cssText = 'color: #94a3b8; font-size: 13px;';
    container.replaceChildren(loadingMessage);
    unsubscribeFriendProfileListener = window.firebase.firestore().collection('users').onSnapshot((snapshot) => {
        registeredUsers = snapshot.docs.map((userDocument) => ({
            id: userDocument.id,
            ...userDocument.data()
        }));
        refreshChatAvatarElements();
        renderFriendsList(loggedInUser);
        searchGlobalUsers();
    }, (error) => {
        console.error('Error loading registered users:', error);
        const errorMessage = document.createElement('p');
        errorMessage.dataset.i18n = 'usersLoadFailed';
        errorMessage.textContent = getCurrentTranslation('usersLoadFailed');
        container.replaceChildren(errorMessage);
    });

    unsubscribeUserFriendsListener = window.firebase.firestore()
        .collection('users').doc(loggedInUser).collection('friends')
        .onSnapshot((snapshot) => {
            currentUserFriends = snapshot.docs.map((friendDocument) => friendDocument.id);
            renderFriendsList(loggedInUser);
            searchGlobalUsers();
        }, (error) => {
            console.error('Error loading friends:', error);
            const errorMessage = document.createElement('p');
            errorMessage.dataset.i18n = 'friendsLoadFailed';
            errorMessage.textContent = getCurrentTranslation('friendsLoadFailed');
            container.replaceChildren(errorMessage);
        });
}

function renderFriendsList(loggedInUser = localStorage.getItem('codm_username') || currentUser) {
    const container = document.getElementById('friendsListContainer');
    if (!container) return;

    const friends = registeredUsers.filter((user) => {
        const name = user.username || user.id;
        return user.id !== loggedInUser && currentUserFriends.includes(user.id);
    });

    container.replaceChildren();
    if (friends.length === 0) {
        const emptyMessage = document.createElement('p');
        emptyMessage.dataset.i18n = 'noFriends';
        emptyMessage.textContent = getCurrentTranslation('noFriends');
        emptyMessage.style.cssText = 'color: #94a3b8; font-size: 13px;';
        container.appendChild(emptyMessage);
        return;
    }

    friends.forEach((user) => {
        const friendName = user.username || user.id;
        const friendItem = document.createElement('div');
        friendItem.className = 'user-directory-item';
        friendItem.setAttribute('data-username', friendName);
        friendItem.style.cssText = 'display: flex; align-items: center; justify-content: space-between; background: #1e293b; padding: 12px; border-radius: 8px; cursor: pointer; margin-bottom: 8px; transition: background 0.2s;';
        friendItem.addEventListener('click', () => openChat(friendName));

        const details = document.createElement('div');
        details.style.cssText = 'display: flex; align-items: center; gap: 12px;';

        const avatar = document.createElement('div');
        avatar.style.cssText = 'width: 40px; height: 40px; background: #475569; border-radius: 50%; position: relative; background-size: cover; background-position: center; flex-shrink: 0;';
        if (typeof user.avatarUrl === 'string' && /^https:\/\//i.test(user.avatarUrl)) {
            avatar.style.backgroundImage = `url("${user.avatarUrl.replace(/["\\]/g, '')}")`;
        }

        const statusDot = document.createElement('span');
        const lastSeenDate = user.lastSeen && typeof user.lastSeen.toDate === 'function'
            ? user.lastSeen.toDate()
            : null;
        const secondsSinceLastSeen = lastSeenDate instanceof Date
            ? (Date.now() - lastSeenDate.getTime()) / 1000
            : Infinity;
        const isReallyOnline = secondsSinceLastSeen >= 0 && secondsSinceLastSeen < 20;
        const status = isReallyOnline ? getCurrentTranslation('online') : getCurrentTranslation('offline');
        const statusColor = isReallyOnline ? '#22c55e' : '#64748b';
        statusDot.style.cssText = `position: absolute; bottom: 0; right: 0; width: 12px; height: 12px; background: ${statusColor}; border: 2px solid #1e293b; border-radius: 50%;`;
        avatar.appendChild(statusDot);

        const text = document.createElement('div');
        const username = document.createElement('h4');
        username.textContent = friendName;
        username.style.cssText = 'margin: 0; color: #f8fafc; font-size: 15px;';

        const statusText = document.createElement('span');
        statusText.dataset.i18n = isReallyOnline ? 'online' : 'offline';
        statusText.textContent = status;
        statusText.style.cssText = 'font-size: 11px; color: #94a3b8; text-transform: capitalize;';
        text.append(username, statusText);
        details.append(avatar, text);

        const actionLabel = document.createElement('span');
        actionLabel.dataset.i18n = 'messageAction';
        actionLabel.textContent = getCurrentTranslation('messageAction');
        actionLabel.style.cssText = 'font-size: 12px; color: #38bdf8; font-weight: 600;';
        const unreadRoom = [loggedInUser, friendName].sort((a, b) => a.localeCompare(b)).join('_');
        const rightSide = document.createElement('div');
        rightSide.style.cssText = 'display: flex; align-items: center;';
        rightSide.append(codmUnreadMakeBadge(unreadRoom), actionLabel);
        friendItem.append(details, rightSide);
        container.appendChild(friendItem);
    });
}

function searchGlobalUsers() {
    const searchInput = document.getElementById('globalSearchInput');
    const container = document.getElementById('globalSearchResults');
    if (!searchInput || !container) return;

    const query = searchInput.value.toLowerCase().trim();
    container.replaceChildren();
    if (!query) return;

    const loggedInUser = localStorage.getItem('codm_username') || currentUser;
    const matches = registeredUsers.filter((user) => {
        const username = user.username || user.id;
        return user.id !== loggedInUser && username.toLowerCase().includes(query);
    });

    if (matches.length === 0) {
        const emptyMessage = document.createElement('p');
        emptyMessage.dataset.i18n = 'noUsers';
        emptyMessage.textContent = getCurrentTranslation('noUsers');
        emptyMessage.style.cssText = 'color: #94a3b8; font-size: 12px;';
        container.appendChild(emptyMessage);
        return;
    }

    matches.forEach((user) => {
        const username = user.username || user.id;
        const item = document.createElement('div');
        item.style.cssText = 'display: flex; align-items: center; justify-content: space-between; background: #1e293b; padding: 10px; border-radius: 6px;';

        const name = document.createElement('span');
        name.textContent = username;
        name.style.cssText = 'color: #f8fafc; font-weight: 600;';

        const addButton = document.createElement('button');
        const alreadyAdded = currentUserFriends.includes(user.id);
        addButton.type = 'button';
        addButton.dataset.i18n = alreadyAdded ? 'added' : 'addFriend';
        addButton.textContent = alreadyAdded
            ? getCurrentTranslation('added')
            : getCurrentTranslation('addFriend');
        addButton.disabled = alreadyAdded;
        addButton.style.cssText = `background: ${alreadyAdded ? '#475569' : '#38bdf8'}; color: ${alreadyAdded ? '#cbd5e1' : '#0f172a'}; border: none; padding: 6px 12px; border-radius: 4px; font-weight: bold; cursor: ${alreadyAdded ? 'default' : 'pointer'};`;
        addButton.addEventListener('click', () => addFriend(user.id));

        item.append(name, addButton);
        container.appendChild(item);
    });
}

async function addFriend(friendUserId) {
    const username = localStorage.getItem('codm_username') || currentUser;
    if (!username || !friendUserId || friendUserId === username) return;
    if (currentUserFriends.includes(friendUserId)) return;
    if (!window.firebase || !window.firebase.firestore) {
        showWelcomeToast('Friend requests are unavailable right now.');
        return;
    }

    try {
        const db = window.firebase.firestore();
        const friend = registeredUsers.find((user) => user.id === friendUserId);
        const friendName = friend ? (friend.username || friend.id) : friendUserId;
        await db.collection('users').doc(username).collection('friends').doc(friendUserId).set({
            username: friendName,
            addedAt: window.firebase.firestore.FieldValue.serverTimestamp()
        });

        if (!currentUserFriends.includes(friendUserId)) currentUserFriends.push(friendUserId);
        renderFriendsList(username);
        searchGlobalUsers();
        showWelcomeToast(`Successfully added ${friendName} as a friend!`);
    } catch (error) {
        console.error('Error adding friend:', error);
        showWelcomeToast('Could not add friend.');
    }
}

function filterUserDirectory() {
    const searchInput = document.getElementById('friendSearchInput');
    if (!searchInput) return;

    const query = searchInput.value.toLowerCase().trim();
    const userCards = document.querySelectorAll('.user-directory-item');

    userCards.forEach((card) => {
        const username = (card.getAttribute('data-username') || '').toLowerCase();
        card.style.display = username.includes(query) ? 'flex' : 'none';
    });
}

function setVideoCallStatus(message) {
    const status = document.getElementById('videoCallStatus');
    if (status) status.textContent = message;
}

function showVideoOverlay() {
    const panel = document.getElementById('videoCallPanel');
    if (!panel) return;
    panel.hidden = false;
    panel.classList.add('is-active');
}

function hideVideoOverlay() {
    const panel = document.getElementById('videoCallPanel');
    if (!panel) return;
    panel.hidden = true;
    panel.classList.remove('is-active');
}

function showVideoCallControls({ showAccept = false, showEnd = false, showVideo = false } = {}) {
    const acceptButton = document.getElementById('acceptVideoCallBtn');
    const declineButton = document.getElementById('declineVideoCallBtn');
    const endButton = document.getElementById('endVideoCallBtn');
    const toggleMicButton = document.getElementById('toggleMicBtn');
    const toggleCamButton = document.getElementById('toggleCamBtn');
    const screenShareButton = document.getElementById('toggleScreenShareBtn');
    const screenshotButton = document.getElementById('captureScreenshotBtn');
    const videos = document.getElementById('videoCallVideos');

    if (acceptButton) acceptButton.hidden = !showAccept;
    if (declineButton) declineButton.hidden = !showAccept;
    if (endButton) endButton.hidden = !showEnd;
    if (toggleMicButton) {
        toggleMicButton.hidden = !showEnd;
        if (showEnd) syncLocalMediaToggle(toggleMicButton, localStream?.getAudioTracks() || [], 'Mute Mic', 'Muted');
    }
    if (toggleCamButton) {
        toggleCamButton.hidden = !showEnd;
        if (showEnd) syncLocalMediaToggle(toggleCamButton, localStream?.getVideoTracks() || [], 'Camera On', 'Camera Off');
    }
    const flipCameraButton = document.getElementById('flipCameraBtn');
    if (flipCameraButton) flipCameraButton.hidden = !showEnd;
    if (screenShareButton) screenShareButton.hidden = !showEnd;
    if (screenshotButton) screenshotButton.hidden = !showEnd;
    if (videos) videos.hidden = !showVideo;
    if (showAccept || showEnd || showVideo) showVideoOverlay();
    else hideVideoOverlay();
}

function syncLocalMediaToggle(button, tracks, enabledLabel, disabledLabel) {
    const enabled = tracks.length > 0 && tracks.every((track) => track.enabled);
    button.textContent = enabled ? enabledLabel : disabledLabel;
    button.setAttribute('aria-pressed', String(!enabled));
    button.disabled = tracks.length === 0;
}

function toggleLocalMedia(kind, button, enabledLabel, disabledLabel) {
    const tracks = kind === 'audio' ? localStream?.getAudioTracks() || [] : localStream?.getVideoTracks() || [];
    if (tracks.length === 0) return;

    const enabled = tracks.some((track) => !track.enabled);
    tracks.forEach((track) => {
        track.enabled = enabled;
    });
    syncLocalMediaToggle(button, tracks, enabledLabel, disabledLabel);
}

async function toggleScreenShare() {
    const button = document.getElementById('toggleScreenShareBtn');
    const connection = peerConnection;
    if (!connection || !localStream) return;

    if (isScreenSharing) {
        await stopScreenShare();
        return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        showWelcomeToast('Screen sharing is not supported by this browser.');
        return;
    }

    try {
        const capturedStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
        const screenTrack = capturedStream.getVideoTracks()[0];
        if (!screenTrack || peerConnection !== connection || connection.signalingState === 'closed') {
            capturedStream.getTracks().forEach((track) => track.stop());
            return;
        }

        const videoSender = connection.getSenders().find((sender) => sender.track?.kind === 'video');
        if (!videoSender) {
            capturedStream.getTracks().forEach((track) => track.stop());
            showWelcomeToast('This call has no video sender available for screen sharing.');
            return;
        }

        const cameraTrack = videoSender.track || localStream.getVideoTracks()[0];
        await videoSender.replaceTrack(screenTrack);
        if (peerConnection !== connection || connection.signalingState === 'closed') {
            screenTrack.stop();
            return;
        }

        screenStream = capturedStream;
        originalVideoTrack = cameraTrack;
        screenVideoSender = videoSender;
        screenShareConnection = connection;
        isScreenSharing = true;
        const localVideo = document.getElementById('localVideo');
        if (localVideo) localVideo.srcObject = capturedStream;
        if (button) {
            button.textContent = '🛑 Stop Sharing';
            button.setAttribute('aria-pressed', 'true');
        }
        screenTrack.addEventListener('ended', () => {
            void stopScreenShare();
        }, { once: true });
    } catch (error) {
        if (error.name !== 'NotAllowedError') {
            console.error('Could not start screen sharing:', error);
            showWelcomeToast('Could not start screen sharing.');
        }
    }
}

// ==========================================
// 🔄 PERFECT RE-ALLOCATED LENS FLIP CONTROLLER (FIXED)
// ==========================================
async function switchCameraLens() {
    if (isSwitchingCamera) return;
    const connection = peerConnection;
    const stream = localStream;
    
    if (!connection || !stream || connection.signalingState === 'closed') {
        showWelcomeToast('Start a video call before switching cameras.');
        return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
        showWelcomeToast(getCurrentTranslation('cameraUnsupported'));
        return;
    }

    isSwitchingCamera = true;
    try {
        if (isScreenSharing) await stopScreenShare();
        if (peerConnection !== connection || connection.signalingState === 'closed') return;

        console.log("Shutting down active video hardware client slots...");

        const videoTracks = stream.getVideoTracks();
        videoTracks.forEach(track => {
            track.stop();
            stream.removeTrack(track);
        });

        currentFacingMode = (currentFacingMode === "user") ? "environment" : "user";

        await new Promise(resolve => setTimeout(resolve, 300));

        if (peerConnection !== connection || connection.signalingState === 'closed') return;

        console.log(`Opening fresh video channel pathway: ${currentFacingMode}`);

        const freshStream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
                facingMode: { ideal: currentFacingMode },
                width: { ideal: 640 },
                height: { ideal: 480 }
            }
        });

        const newVideoTrack = freshStream.getVideoTracks()[0];
        stream.addTrack(newVideoTrack);

        const senders = connection.getSenders();
        const videoSender = senders.find(sender => sender.track && sender.track.kind === "video");
        
        if (videoSender) {
            await videoSender.replaceTrack(newVideoTrack);
            console.log("WebRTC video track successfully switched in the public internet tunnel!");
        }

        freshStream.getTracks().filter(track => track !== newVideoTrack).forEach(track => track.stop());

        const localVideoEl = document.getElementById('localVideo');
        if (localVideoEl) {
            localVideoEl.srcObject = stream;
        }

        const flipBtn = document.getElementById('flipCameraBtn');
        if (flipBtn) {
            flipBtn.innerText = (currentFacingMode === "user") ? "🔄 Back Camera" : "🔄 Front Camera";
        }

    } catch (err) {
        console.error("Camera hardware layer failed to initialize: ", err);
        showWelcomeToast("Hindi mabuksan ang camera. Siguraduhing walang ibang app na gumagamit nito.");
    } finally {
        isSwitchingCamera = false;
    }
}

async function stopScreenShare() {
    if (!isScreenSharing) return;

    const capturedStream = screenStream;
    const cameraTrack = originalVideoTrack;
    const videoSender = screenVideoSender;
    const connection = screenShareConnection;
    isScreenSharing = false;
    screenStream = null;
    originalVideoTrack = null;
    screenVideoSender = null;
    screenShareConnection = null;

    capturedStream?.getTracks().forEach((track) => {
        track.onended = null;
        if (track.readyState !== 'ended') track.stop();
    });

    if (peerConnection === connection && connection?.signalingState !== 'closed' && videoSender && cameraTrack) {
        try {
            await videoSender.replaceTrack(cameraTrack);
        } catch (error) {
            console.error('Could not restore the camera video track:', error);
        }
    }

    const localVideo = document.getElementById('localVideo');
    if (localVideo && peerConnection === connection) localVideo.srcObject = localStream;
    const button = document.getElementById('toggleScreenShareBtn');
    if (button) {
        button.textContent = '🖥️ Share Screen';
        button.setAttribute('aria-pressed', 'false');
    }
}

function captureRemoteVideoSnapshot() {
    const remoteVideo = document.getElementById('remoteVideo');
    if (!remoteVideo || remoteVideo.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
        !remoteVideo.videoWidth || !remoteVideo.videoHeight) {
        showWelcomeToast('There is no active remote video frame to capture.');
        return;
    }

    try {
        const canvas = document.createElement('canvas');
        canvas.width = remoteVideo.videoWidth;
        canvas.height = remoteVideo.videoHeight;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas rendering is unavailable.');
        context.drawImage(remoteVideo, 0, 0, canvas.width, canvas.height);

        const downloadLink = document.createElement('a');
        downloadLink.href = canvas.toDataURL('image/png');
        downloadLink.download = `CodmCinema-Snapshot-${Date.now()}.png`;
        document.body.appendChild(downloadLink);
        downloadLink.click();
        downloadLink.remove();
    } catch (error) {
        console.error('Could not capture remote video snapshot:', error);
        showWelcomeToast('Could not capture this video frame.');
    }
}

function subscribeToRemoteIceCandidates(candidateCollection, connection) {
    return candidateCollection.onSnapshot((snapshot) => {
        snapshot.docChanges().forEach((change) => {
            if (change.type !== 'added' || peerConnection !== connection) return;
            const candidate = new RTCIceCandidate(change.doc.data());
            addRemoteIceCandidate(candidate, connection).catch((error) => {
                console.error('Could not add remote ICE candidate:', error);
            });
        });
    }, (error) => {
        console.error('Could not listen for remote ICE candidates:', error);
    });
}

async function addRemoteIceCandidate(candidate, connection) {
    if (peerConnection !== connection) return;
    if (!connection.remoteDescription) {
        pendingRemoteIceCandidates.push({ candidate, connection });
        return;
    }
    await connection.addIceCandidate(candidate);
}

async function flushPendingRemoteIceCandidates(connection) {
    const pendingCandidates = pendingRemoteIceCandidates;
    pendingRemoteIceCandidates = [];
    for (const pending of pendingCandidates) {
        if (pending.connection !== connection || peerConnection !== connection) continue;
        await connection.addIceCandidate(pending.candidate);
    }
}

function configurePeerConnection(connection) {
    connection.ontrack = (event) => {
        remoteStream = event.streams[0] || new MediaStream([event.track]);
        const remoteVideo = document.getElementById('remoteVideo');
        if (remoteVideo) remoteVideo.srcObject = remoteStream;
        showVideoCallControls({ showEnd: true, showVideo: true });
    };
    connection.onconnectionstatechange = () => {
        if (peerConnection !== connection) return;
        updateNetworkStatusForConnection(connection);
        if (connection.connectionState === 'connected') {
            startCallTimer();
            setVideoCallStatus(getCurrentTranslation('callConnected'));
            reportCallPath(connection);
        } else if (connection.connectionState === 'failed') {
            setVideoCallStatus(getCurrentTranslation('callFailed'));
            if (activeCallRef) {
                activeCallRef.update({ status: 'ended' }).catch((error) => {
                    console.error('Could not close failed video call:', error);
                });
            }
            cleanupVideoCall();
        }
    };
}

function updateStatusBadgeStyle(element, color) {
    if (!element) return;
    element.style.backgroundColor = color;
    element.style.boxShadow = `0 0 6px ${color}`;
}

function setConnectionStatus(text, color) {
    const badgeText = document.getElementById('statusIndicatorText');
    const badgeDot = document.getElementById('statusIndicatorDot');
    const badge = document.getElementById('connectionStatusBadge');
    if (badgeText) badgeText.textContent = text;
    if (badge) badge.style.color = color;
    updateStatusBadgeStyle(badgeDot, color);
}

function updateNetworkStatusForConnection(connection) {
    if (connection.connectionState === 'connected' ||
        connection.iceConnectionState === 'connected' ||
        connection.iceConnectionState === 'completed') {
        setConnectionStatus('CONNECTED · CHECKING VIDEO', '#46bcff');
    } else if (connection.connectionState === 'failed' || connection.iceConnectionState === 'failed') {
        setConnectionStatus('CONNECTION FAILED', '#ff4655');
    } else if (connection.connectionState === 'disconnected' || connection.iceConnectionState === 'disconnected') {
        setConnectionStatus('RECONNECTING', '#ffaa46');
    } else {
        setConnectionStatus('CONNECTING', '#ffaa46');
    }
}

function startNetworkQualityWatchdog(connection) {
    stopNetworkQualityWatchdog();
    if (!connection) return;
    lastInboundVideoStats = null;
    updateNetworkStatusForConnection(connection);

    connectionStatsInterval = setInterval(async () => {
        if (peerConnection !== connection || connection.signalingState === 'closed') {
            stopNetworkQualityWatchdog();
            return;
        }

        try {
            const stats = await connection.getStats();
            let bytesReceived = 0;
            let hasInboundVideo = false;
            let hasInboundAudio = false;
            stats.forEach((report) => {
                if (report.type !== 'inbound-rtp') return;
                if (report.kind === 'video' || report.mediaType === 'video') {
                    hasInboundVideo = true;
                    bytesReceived += report.bytesReceived || 0;
                } else if (report.kind === 'audio' || report.mediaType === 'audio') hasInboundAudio = true;
            });
            if (peerConnection !== connection) return;

            if (!hasInboundVideo) {
                if (hasInboundAudio && (connection.iceConnectionState === 'connected' || connection.iceConnectionState === 'completed')) {
                    setConnectionStatus('CONNECTED · AUDIO ONLY', '#46bcff');
                } else {
                    updateNetworkStatusForConnection(connection);
                }
                return;
            }

            const sampleTime = Date.now();
            if (!lastInboundVideoStats || bytesReceived < lastInboundVideoStats.bytesReceived) {
                lastInboundVideoStats = { bytesReceived, sampleTime };
                setConnectionStatus('CONNECTED · MEASURING VIDEO', '#46bcff');
                return;
            }

            const elapsedMs = sampleTime - lastInboundVideoStats.sampleTime;
            const bitrateMbps = elapsedMs > 0
                ? ((bytesReceived - lastInboundVideoStats.bytesReceived) * 8 / elapsedMs / 1000)
                : 0;
            lastInboundVideoStats = { bytesReceived, sampleTime };

            if (connection.iceConnectionState !== 'connected' && connection.iceConnectionState !== 'completed') {
                updateNetworkStatusForConnection(connection);
            } else if (bitrateMbps >= 1.5) {
                setConnectionStatus(`EXCELLENT · ${bitrateMbps.toFixed(2)} Mbps`, '#46f5a0');
            } else if (bitrateMbps >= 0.5) {
                setConnectionStatus(`LIMITED · ${bitrateMbps.toFixed(2)} Mbps`, '#ffaa46');
            } else {
                setConnectionStatus(`LOW VIDEO · ${bitrateMbps.toFixed(2)} Mbps`, '#ff4655');
            }
        } catch (error) {
            if (peerConnection === connection) {
                console.warn('Could not read WebRTC network stats:', error);
            }
        }
    }, 2000);
}

function stopNetworkQualityWatchdog() {
    if (connectionStatsInterval !== null) {
        clearInterval(connectionStatsInterval);
        connectionStatsInterval = null;
    }
    lastInboundVideoStats = null;
}

function startCallTimer() {
    if (callStartTime === null) callStartTime = Date.now();
}

function clearCallTimeout() {
    if (callTimeoutTimer !== null) {
        clearTimeout(callTimeoutTimer);
        callTimeoutTimer = null;
    }
}

async function logCallToFirestore() {
    const startedAt = callStartTime;
    const callLog = activeCallLog;
    callStartTime = null;
    activeCallLog = null;
    if (startedAt === null || !callLog || !window.firebase || !window.firebase.firestore) return;

    const durationSeconds = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
    const minutes = Math.floor(durationSeconds / 60);
    const seconds = durationSeconds % 60;
    const duration = minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;

    try {
        await callLog.callRef.update({
            duration,
            durationSeconds,
            endedAt: window.firebase.firestore.FieldValue.serverTimestamp()
        });
    } catch (error) {
        console.error('Could not save video call history:', error);
    }
}

function cleanupVideoCall({ stopMedia = true } = {}) {
    stopNetworkQualityWatchdog();
    clearCallTimeout();
    void logCallToFirestore();
    if (screenStream) {
        screenStream.getTracks().forEach((track) => {
            track.onended = null;
            if (track.readyState !== 'ended') track.stop();
        });
    }
    screenStream = null;
    originalVideoTrack = null;
    screenVideoSender = null;
    screenShareConnection = null;
    isScreenSharing = false;
    const screenShareButton = document.getElementById('toggleScreenShareBtn');
    if (screenShareButton) {
        screenShareButton.textContent = '🖥️ Share Screen';
        screenShareButton.setAttribute('aria-pressed', 'false');
    }
    if (activeCallUnsubscribe) activeCallUnsubscribe();
    if (localIceUnsubscribe) localIceUnsubscribe();
    if (remoteIceUnsubscribe) remoteIceUnsubscribe();
    activeCallUnsubscribe = null;
    localIceUnsubscribe = null;
    remoteIceUnsubscribe = null;
    incomingCallRef = null;
    activeCallRef = null;
    pendingRemoteIceCandidates = [];

    if (peerConnection) {
        peerConnection.ontrack = null;
        peerConnection.onconnectionstatechange = null;
        peerConnection.close();
        peerConnection = null;
    }
    if (stopMedia && localStream) {
        localStream.getTracks().forEach((track) => track.stop());
        localStream = null;
    }
    remoteStream = null;
    const remoteVideo = document.getElementById('remoteVideo');
    if (remoteVideo) remoteVideo.srcObject = null;
    if (stopMedia) {
        const localVideo = document.getElementById('localVideo');
        if (localVideo) localVideo.srcObject = null;
        showVideoCallControls();
        hideVideoOverlay();
    } else {
        const localVideo = document.getElementById('localVideo');
        if (localVideo) localVideo.srcObject = localStream;
    }
}

async function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        showWelcomeToast(getCurrentTranslation('cameraUnsupported'));
        return null;
    }

    try {
        if (!localStream || localStream.getTracks().every((track) => track.readyState === 'ended')) {
            localStream = await navigator.mediaDevices.getUserMedia({
                video: {
                    facingMode: { ideal: currentFacingMode },
                    width: { ideal: 640 },
                    height: { ideal: 480 }
                },
                audio: true
            });
            currentFacingMode = localStream.getVideoTracks()[0]?.getSettings().facingMode || currentFacingMode;
        }
        const localVideo = document.getElementById('localVideo');
        if (localVideo) localVideo.srcObject = localStream;
        showVideoCallControls({ showVideo: true });
        console.log('Camera started successfully.');
        return localStream;
    } catch (error) {
        console.error('Could not access camera and microphone:', error);
        showWelcomeToast(getCurrentTranslation('cameraPermissionError'));
        return null;
    }
}

async function startCall(chatId, friendUsername) {
    const username = localStorage.getItem('codm_username') || currentUser;
    if (!username || !friendUsername || chatId !== currentChatRoomId || !localStream) {
        console.error('Cannot start video call: chat, user, or local media is unavailable.');
        return;
    }
    if (typeof RTCPeerConnection === 'undefined') {
        setVideoCallStatus(getCurrentTranslation('callFailed'));
        showWelcomeToast(getCurrentTranslation('callFailed'));
        return;
    }
    if (!window.firebase || !window.firebase.firestore) {
        showWelcomeToast(getCurrentTranslation('chatUnavailable'));
        return;
    }

    showVideoOverlay();
    setVideoCallStatus(`${getCurrentTranslation('calling')} ${friendUsername}...`);
    cleanupVideoCall({ stopMedia: false });
    const db = window.firebase.firestore();
    const callRef = db.collection('calls').doc();
    activeCallLog = { caller: username, receiver: friendUsername, callRef };
    await refreshRtcConfig();
    const connection = new RTCPeerConnection(rtcConfig);
    peerConnection = connection;
    activeCallRef = callRef;
    configurePeerConnection(connection);
    startNetworkQualityWatchdog(connection);
    localStream.getTracks().forEach((track) => connection.addTrack(track, localStream));

    const offerCandidates = callRef.collection('offerCandidates');
    const answerCandidates = callRef.collection('answerCandidates');
    connection.onicecandidate = (event) => {
        if (event.candidate && peerConnection === connection) {
            offerCandidates.add(event.candidate.toJSON()).catch((error) => {
                console.error('Could not save caller ICE candidate:', error);
            });
        }
    };

    try {
        const offer = await connection.createOffer();
        await connection.setLocalDescription(offer);
        await callRef.set({
            chatId,
            caller: username,   
            callee: friendUsername,
            status: 'ringing',
            offer: { type: offer.type, sdp: offer.sdp },
            createdAt: window.firebase.firestore.FieldValue.serverTimestamp()
        });
        notifyCallPush(callRef.id, 'ring');   // wakes the callee's locked / closed phone

        if (peerConnection !== connection) return;
        setVideoCallStatus(`${getCurrentTranslation('calling')} ${friendUsername}...`);
        showVideoCallControls({ showEnd: true, showVideo: true });
        callTimeoutTimer = setTimeout(async () => {
            callTimeoutTimer = null;
            try {
                const wasMarkedMissed = await db.runTransaction(async (transaction) => {
                    const snapshot = await transaction.get(callRef);
                    if (!snapshot.exists || snapshot.data().status !== 'ringing') return false;
                    transaction.update(callRef, {
                        status: 'missed',
                        type: 'Missed Call',
                        duration: '—',
                        durationSeconds: 0,
                        endedAt: window.firebase.firestore.FieldValue.serverTimestamp()
                    });
                    return true;
                });
                if (wasMarkedMissed) {
                    console.log(`No answer from ${friendUsername} after 30 seconds.`);
                }
            } catch (error) {
                console.error('Could not mark unanswered video call as missed:', error);
            }
        }, 30000);

        activeCallUnsubscribe = callRef.onSnapshot(async (snapshot) => {
            if (peerConnection !== connection || !snapshot.exists) return;
            const callData = snapshot.data();
            if (callData.answer || callData.status !== 'ringing') clearCallTimeout();
            if (callData.status === 'missed') {
                setVideoCallStatus(`${friendUsername} did not answer.`);
                cleanupVideoCall();
                showWelcomeToast(`${friendUsername} did not answer.`);
                return;
            }
            if (callData.status === 'rejected') {
                setVideoCallStatus(getCurrentTranslation('callDeclined'));
                cleanupVideoCall();
                return;
            }
            if (callData.status === 'ended') {
                setVideoCallStatus(getCurrentTranslation('callEnded'));
                cleanupVideoCall();
                return;
            }
            if (callData.answer && !connection.remoteDescription) {
                try {
                    await connection.setRemoteDescription(new RTCSessionDescription(callData.answer));
                    await flushPendingRemoteIceCandidates(connection);
                } catch (error) {
                    console.error('Could not apply call answer:', error);
                    setVideoCallStatus(getCurrentTranslation('callFailed'));
                }
            }
        }, (error) => {
            console.error('Could not listen for call answer:', error);
        });
        remoteIceUnsubscribe = subscribeToRemoteIceCandidates(answerCandidates, connection);
    } catch (error) {
        console.error('Could not start video call:', error);
        setVideoCallStatus(getCurrentTranslation('callFailed'));
        cleanupVideoCall();
        showWelcomeToast(getCurrentTranslation('callFailed'));
    }
}

function hideIncomingVideoCallBanner() {
    const banner = document.getElementById('incomingVideoCallBanner');
    if (banner) banner.remove();
    callRingtone.pause();
    callRingtone.currentTime = 0;
}

function getSavedRingtoneKey() {
    const username = localStorage.getItem('codm_username') || currentUser || 'STEVEN';
    const savedKey = localStorage.getItem(`ringtone_${username}`) || 'classic';
    return availableRingtoneKeys.has(savedKey) ? savedKey : 'classic';
}

function getRingtoneUrl(trackKey) {
    const fileName = ringtoneFiles[trackKey] || ringtoneFiles.classic;
    const assetPath = sourceFolderHosting ? `../public/${fileName}` : fileName;
    return new URL(assetPath, appBaseUrl).href;
}

function getActiveRingtoneAudioElement() {
    const ringtone = callRingtone;
    const selectedUrl = getRingtoneUrl(getSavedRingtoneKey());
    if (ringtone.src !== selectedUrl) {
        ringtone.pause();
        ringtone.src = selectedUrl;
        ringtone.loop = true;
        ringtone.load();
    }
    return ringtone;
}

function initializeRingtoneSelector() {
    const selector = document.getElementById('ringtoneSelect');
    if (!selector) return;

    const username = localStorage.getItem('codm_username') || currentUser || 'STEVEN';
    const savedKey = getSavedRingtoneKey();
    selector.value = savedKey;
    localStorage.setItem(`ringtone_${username}`, savedKey);
    callRingtone.src = getRingtoneUrl(savedKey);
    callRingtone.loop = true;

    selector.addEventListener('change', () => {
        const pickedKey = selector.value;
        if (!Object.prototype.hasOwnProperty.call(ringtoneFiles, pickedKey) || selector.selectedOptions[0]?.disabled) return;

        localStorage.setItem(`ringtone_${username}`, pickedKey);
        const isRinging = Boolean(document.getElementById('incomingVideoCallBanner')) && !callRingtone.paused;
        callRingtone.pause();
        callRingtone.src = getRingtoneUrl(pickedKey);
        callRingtone.loop = true;
        callRingtone.load();
        if (isRinging) callRingtone.play().catch(() => {});
        else playRingtonePreview(pickedKey);
    });
}

function playRingtonePreview(trackKey) {
    if (previewAudioTracker) {
        previewAudioTracker.pause();
        previewAudioTracker.currentTime = 0;
    }
    clearTimeout(previewAudioTimeout);
    previewAudioTracker = new Audio(getRingtoneUrl(trackKey));
    previewAudioTracker.loop = false;
    previewAudioTracker.play().catch((error) => {
        console.warn('Could not preview selected ringtone:', error);
    });
    previewAudioTimeout = setTimeout(() => {
        if (!previewAudioTracker) return;
        previewAudioTracker.pause();
        previewAudioTracker.currentTime = 0;
    }, 2000);
}

function handleAcceptVideoCallClick() {
    console.log('Force hiding incoming call prompt.');
    hideIncomingVideoCallBanner();
    handleAcceptCall();
}

function showIncomingVideoCallBanner(callDocument) {
    let banner = document.getElementById('incomingVideoCallBanner');
    if (banner && banner.dataset.callId !== callDocument.id) {
        banner.remove();
        banner = null;
    }
    if (!banner) {
        banner = document.createElement('div');
        banner.id = 'incomingVideoCallBanner';
        banner.style.cssText = 'position:fixed; top:16px; left:50%; transform:translateX(-50%); z-index:100002; width:min(360px, calc(100% - 32px)); box-sizing:border-box; padding:14px; background:#1e293b; color:#f8fafc; border:1px solid #475569; border-radius:10px; box-shadow:0 10px 25px rgba(0,0,0,.45);';
        const message = document.createElement('p');
        message.id = 'incomingVideoCallMessage';
        message.style.cssText = 'margin:0 0 10px; font-size:14px;';
        const actions = document.createElement('div');
        actions.style.cssText = 'display:flex; gap:8px;';
        const acceptButton = document.createElement('button');
        acceptButton.type = 'button';
        acceptButton.textContent = getCurrentTranslation('acceptCall');
        acceptButton.style.cssText = 'margin:0;';
        acceptButton.addEventListener('click', handleAcceptVideoCallClick);
        const declineButton = document.createElement('button');
        declineButton.type = 'button';
        declineButton.textContent = getCurrentTranslation('declineCall');
        declineButton.style.cssText = 'margin:0; background:#475569;';
        declineButton.addEventListener('click', () => declineIncomingCall());
        actions.append(acceptButton, declineButton);
        banner.append(message, actions);
        document.body.appendChild(banner);
    }

    banner.dataset.callId = callDocument.id;
    incomingCallRef = callDocument.ref;
    const message = document.getElementById('incomingVideoCallMessage');
    if (message) message.textContent = `${getCurrentTranslation('incomingCall')} ${callDocument.data().caller}.`;
    const ringtone = getActiveRingtoneAudioElement();
    if (ringtone.paused) {
        ringtone.currentTime = 0;
        ringtone.play().catch((error) => {
            console.log('Browser blocked incoming-call ringtone playback:', error);
        });
    }
}

function listenForIncomingVideoCalls() {
    if (!window.firebase || !window.firebase.firestore) return;
    const username = localStorage.getItem('codm_username') || currentUser;
    if (!username) return;

    if (incomingVideoCallUnsubscribe) incomingVideoCallUnsubscribe();
    incomingVideoCallUnsubscribe = window.firebase.firestore().collection('calls')
        .where('callee', '==', username)
        .onSnapshot((snapshot) => {
            snapshot.docChanges().forEach((change) => {
                if (change.type !== 'modified') return;
                const callData = change.doc.data();
                if (callData.status !== 'canceled' || callData.caller === username) return;
                if (incomingCallRef && incomingCallRef.id === change.doc.id) incomingCallRef = null;
                hideIncomingVideoCallBanner();
                triggerCallCanceledToast(callData.caller);
            });

            if (peerConnection) return;
            const incomingCall = snapshot.docs.find((callDocument) => {
                const callData = callDocument.data();
                return callData.status === 'ringing' && callData.caller !== username && Boolean(callData.offer);
            });
            if (incomingCall) {
                showIncomingVideoCallBanner(incomingCall);
            } else {
                incomingCallRef = null;
                hideIncomingVideoCallBanner();
            }
        }, (error) => {
            console.error('Could not listen for incoming video calls:', error);
        });
}

function triggerCallCanceledToast(callerName) {
    const toast = document.getElementById('callCanceledToast');
    const message = document.getElementById('callCanceledMessage');
    if (!toast || !message) return;

    message.textContent = `Call canceled by ${callerName || 'caller'}`;
    toast.style.display = 'flex';
    clearTimeout(callCanceledToastTimeout);
    callCanceledToastTimeout = setTimeout(() => {
        toast.style.display = 'none';
        callCanceledToastTimeout = null;
    }, 4000);
}

function listenForIncomingCalls(chatId, friendUsername) {
    if (!window.firebase || !window.firebase.firestore) return;
    const username = localStorage.getItem('codm_username') || currentUser;
    if (!username) return;

    incomingCallUnsubscribe = window.firebase.firestore().collection('calls')
        .where('chatId', '==', chatId)
        .onSnapshot((snapshot) => {
            const incomingCall = snapshot.docs.find((callDocument) => {
                const callData = callDocument.data();
                return callData.callee === username &&
                    callData.caller === friendUsername &&
                    callData.status === 'ringing' &&
                    Boolean(callData.offer);
            });
            const acceptButton = document.getElementById('acceptVideoCallBtn');
            if (incomingCall && !peerConnection) {
                incomingCallRef = incomingCall.ref;
                setVideoCallStatus(`${getCurrentTranslation('incomingCall')} ${friendUsername}.`);
                showVideoCallControls({ showAccept: true });
            } else if (!peerConnection && acceptButton) {
                incomingCallRef = null;
                setVideoCallStatus(getCurrentTranslation('callReady'));
                showVideoCallControls();
            }
        }, (error) => {
            console.error('Could not listen for incoming video calls:', error);
        });
}

async function joinCall(chatId, callId) {
    if (!localStream || !window.firebase || !window.firebase.firestore) return;
    if (peerConnection) {
        console.warn('Ignoring duplicate video call join request.');
        return;
    }
    if (typeof RTCPeerConnection === 'undefined') {
        setVideoCallStatus(getCurrentTranslation('callFailed'));
        showWelcomeToast(getCurrentTranslation('callFailed'));
        return;
    }
    showVideoOverlay();
    setVideoCallStatus(getCurrentTranslation('connectingCall'));
    const callRef = window.firebase.firestore().collection('calls').doc(callId);
    await refreshRtcConfig();
    const connection = new RTCPeerConnection(rtcConfig);
    peerConnection = connection;
    activeCallRef = callRef;
    configurePeerConnection(connection);
    startNetworkQualityWatchdog(connection);
    localStream.getTracks().forEach((track) => connection.addTrack(track, localStream));

    try {
        const callSnapshot = await callRef.get();
        const callData = callSnapshot.exists ? callSnapshot.data() : null;
        const username = localStorage.getItem('codm_username') || currentUser;
        if (!callData || callData.chatId !== chatId || callData.callee !== username ||
            callData.status !== 'ringing' || !callData.offer || callData.answer) {
            throw new Error('No matching active call offer was found.');
        }
        activeCallLog = { caller: callData.caller, receiver: callData.callee, callRef };

        const answerCandidates = callRef.collection('answerCandidates');
        const offerCandidates = callRef.collection('offerCandidates');
        connection.onicecandidate = (event) => {
            if (event.candidate && peerConnection === connection) {
                answerCandidates.add(event.candidate.toJSON()).catch((error) => {
                    console.error('Could not save receiver ICE candidate:', error);
                });
            }
        };
        remoteIceUnsubscribe = subscribeToRemoteIceCandidates(offerCandidates, connection);
        activeCallUnsubscribe = callRef.onSnapshot((snapshot) => {
            if (peerConnection !== connection || !snapshot.exists) return;
            const currentCall = snapshot.data();
            if (currentCall.status === 'ended' || currentCall.status === 'rejected' || currentCall.status === 'canceled') {
                setVideoCallStatus(currentCall.status === 'rejected'
                    ? getCurrentTranslation('callDeclined')
                    : getCurrentTranslation('callEnded'));
                cleanupVideoCall();
            }
        }, (error) => {
            console.error('Could not listen for video call status:', error);
        });
        await connection.setRemoteDescription(new RTCSessionDescription(callData.offer));
        await flushPendingRemoteIceCandidates(connection);
        const answer = await connection.createAnswer();
        await connection.setLocalDescription(answer);
        const answerWasAccepted = await window.firebase.firestore().runTransaction(async (transaction) => {
            const latestCall = await transaction.get(callRef);
            if (!latestCall.exists || latestCall.data().status !== 'ringing') return false;
            transaction.update(callRef, {
                answer: { type: answer.type, sdp: answer.sdp },
                status: 'active'
            });
            return true;
        });
        if (!answerWasAccepted) {
            cleanupVideoCall();
            return;
        }

        if (peerConnection !== connection) return;
        incomingCallRef = null;
        hideIncomingVideoCallBanner();
        setVideoCallStatus(getCurrentTranslation('connectingCall'));
        showVideoCallControls({ showEnd: true, showVideo: true });
    } catch (error) {
        console.error('Could not join video call:', error);
        setVideoCallStatus(getCurrentTranslation('callFailed'));
        cleanupVideoCall();
        showWelcomeToast(getCurrentTranslation('callFailed'));
    }
}

async function startVideoCall() {
    if (!currentChatRoomId || !currentActiveChatFriend) return;
    showVideoOverlay();
    const stream = await startCamera();
    if (!stream) {
        hideVideoOverlay();
        return;
    }
    await startCall(currentChatRoomId, currentActiveChatFriend);
}

async function handleAcceptCall() {
    if (!incomingCallRef || isAcceptingVideoCall) return;
    isAcceptingVideoCall = true;
    const callRef = incomingCallRef;
    let callData;
    try {
        const callSnapshot = await callRef.get();
        callData = callSnapshot.exists ? callSnapshot.data() : null;
    } catch (error) {
        console.error('Could not load incoming video call:', error);
        showWelcomeToast(getCurrentTranslation('callFailed'));
        isAcceptingVideoCall = false;
        return;
    }

    const username = localStorage.getItem('codm_username') || currentUser;
    if (!callData || callData.callee !== username || callData.status !== 'ringing') {
        incomingCallRef = null;
        hideIncomingVideoCallBanner();
        setVideoCallStatus(getCurrentTranslation('callEnded'));
        isAcceptingVideoCall = false;
        return;
    }

    hideIncomingVideoCallBanner();
    showVideoOverlay();
    setVideoCallStatus(getCurrentTranslation('connectingCall'));
    if (currentChatRoomId !== callData.chatId) {
        switchTab('messages');
        openChat(callData.caller);
        incomingCallRef = callRef;
        showVideoOverlay();
    }

    try {
        const stream = await startCamera();
        if (!stream) {
            hideVideoOverlay();
            showIncomingVideoCallBanner({
                id: callRef.id,
                ref: callRef,
                data: () => callData
            });
            return;
        }
        await joinCall(callData.chatId, callRef.id);
    } catch (error) {
        console.error('Could not accept incoming video call:', error);
        setVideoCallStatus(getCurrentTranslation('callFailed'));
        hideVideoOverlay();
        showWelcomeToast(getCurrentTranslation('callFailed'));
    } finally {
        isAcceptingVideoCall = false;
    }
}

function acceptIncomingCall() {
    return handleAcceptCall();
}

async function declineIncomingCall() {
    if (!incomingCallRef) return;
    const callRef = incomingCallRef;
    incomingCallRef = null;
    try {
        await callRef.update({
            status: 'rejected',
            type: 'Declined Call',
            duration: '—',
            durationSeconds: 0,
            endedAt: window.firebase.firestore.FieldValue.serverTimestamp()
        });
        hideIncomingVideoCallBanner();
        setVideoCallStatus(getCurrentTranslation('callDeclined'));
        showVideoCallControls();
    } catch (error) {
        console.error('Could not decline video call:', error);
        showWelcomeToast(getCurrentTranslation('callFailed'));
    }
}

async function endVideoCall() {
    const callRef = activeCallRef;
    const callLog = activeCallLog;
    if (callRef) {
        const isCallerCanceling = callStartTime === null &&
            callLog?.caller === (localStorage.getItem('codm_username') || currentUser);
        const update = {
            status: isCallerCanceling ? 'canceled' : 'ended',
            endedAt: window.firebase.firestore.FieldValue.serverTimestamp()
        };
        if (isCallerCanceling) {
            update.type = 'Call Canceled';
            update.duration = '—';
            update.durationSeconds = 0;
        }
        try {
            await callRef.update(update);
            if (isCallerCanceling) notifyCallPush(callRef.id, 'end');
        } catch (error) {
            console.error('Could not update ended call status:', error);
        }
    }
    cleanupVideoCall();
    setVideoCallStatus(getCurrentTranslation('callEnded'));
}

function openChat(friendUsername) {
    const chatUser = localStorage.getItem('codm_username') || currentUser;
    if (!chatUser || !friendUsername) return;

    if (currentChatRoomId) clearChatTyping(currentChatRoomId);
    if (activeCallRef) endVideoCall();
    if (incomingCallUnsubscribe) incomingCallUnsubscribe();
    incomingCallUnsubscribe = null;
    currentActiveChatFriend = friendUsername;
    currentChatRoomId = [chatUser, friendUsername].sort((firstName, secondName) => firstName.localeCompare(secondName)).join('_');
    clearUnreadMessageCount();

    let friendsView = document.getElementById('friendsListView');
    let chatView = document.getElementById('activeChatView');
    let friendName = document.getElementById('activeChatTitle');

    if (friendsView) friendsView.style.display = 'none';
    if (chatView) chatView.style.display = 'flex';
    if (friendName) {
        const language = localStorage.getItem('codmCinemaLang') || 'en';
        friendName.textContent = translations[language].chatWith + ' ' + friendUsername;
    }
    setVideoCallStatus(getCurrentTranslation('callReady'));
    showVideoCallControls();
    listenForIncomingCalls(currentChatRoomId, friendUsername);

    console.log('Opened chat room:', currentChatRoomId);
    loadChatMessages(friendUsername);
}

function updateChatBadge() {
    const badge = document.getElementById('chatBadge');
    if (!badge) return;
    badge.textContent = unreadMessageCount > 99 ? '99+' : String(unreadMessageCount);
    badge.hidden = unreadMessageCount === 0;
    badge.setAttribute('aria-label', `${unreadMessageCount} unread messages`);
}

function clearUnreadMessageCount() {
    // Only the chat that is open is cleared; other friends keep their unread counts
    if (currentChatRoomId) { codmUnreadClear(currentChatRoomId); return; }
    updateChatBadge();
}

function initGlobalMessageListener() {
    if (!window.firebase || !window.firebase.firestore) return;

    const username = localStorage.getItem('codm_username') || currentUser;
    if (!username) return;

    if (unsubscribeGlobalMessageListener) unsubscribeGlobalMessageListener();
    codmUnreadRefresh();
    unsubscribeGlobalMessageListener = window.firebase.firestore().collection('chats')
        .onSnapshot((snapshot) => {
            snapshot.docChanges().forEach((change) => {
                if (change.type !== 'added' && change.type !== 'modified') return;

                const chatRoomId = change.doc.id;
                if (!chatRoomId.split('_').includes(username)) return;

                const roomData = change.doc.data();
                const latestMessage = roomData.lastMessage;
                if (!latestMessage || !latestMessage.id || !latestMessage.sender || latestMessage.sender === username) return;
                if (notifiedMessageIds.has(latestMessage.id)) return;
                notifiedMessageIds.add(latestMessage.id);

                const sentAt = latestMessage.timestamp && latestMessage.timestamp.toDate
                    ? latestMessage.timestamp.toDate().getTime()
                    : Number(latestMessage.timestamp) || 0;
                const messagesSection = document.getElementById('messagesSection');
                const activeChatView = document.getElementById('activeChatView');
                const isCurrentlyInThisChat = currentChatRoomId === chatRoomId &&
                    messagesSection && messagesSection.style.display !== 'none' &&
                    activeChatView && activeChatView.style.display !== 'none';
                if (isCurrentlyInThisChat) {
                    codmUnreadClear(chatRoomId);   // reading it live = seen
                    return;
                }
                // Sent while the app was closed: keep it marked unread, but no popup
                if (sentAt && Date.now() - sentAt > 60000) {
                    if (sentAt > codmUnreadSeenAt(chatRoomId)) codmUnreadEnsure(chatRoomId, 1);
                    return;
                }
                codmUnreadBump(chatRoomId);
                const preview = latestMessage.text || (latestMessage.imageUrl ? 'Sent an attachment' : 'New message');
                if (codmPushPref('messages')) showNotificationPopup(latestMessage.sender, preview);
            });
        }, (error) => {
            console.error('Error listening for global chat messages:', error);
        });
}

function streamLiveCallLogs(username) {
    const historyList = document.getElementById('callHistoryList');
    if (!historyList || !window.firebase || !window.firebase.firestore || !username) return;
    if (callHistoryUnsubscribe) callHistoryUnsubscribe();

    let outgoingCalls = [];
    let incomingCalls = [];
    const renderCallHistory = () => {
        const recordsById = new Map();
        [...outgoingCalls, ...incomingCalls].forEach((record) => {
            if (record.duration || record.endedAt) recordsById.set(record.id, record);
        });
        const records = Array.from(recordsById.values()).sort((first, second) => {
            const firstTime = first.endedAt?.toMillis ? first.endedAt.toMillis() : 0;
            const secondTime = second.endedAt?.toMillis ? second.endedAt.toMillis() : 0;
            return secondTime - firstTime;
        });

        const view = codmCallHistoryChrome(historyList, username, records, renderCallHistory);
        historyList.replaceChildren();
        if (view.length === 0) {
            const emptyMessage = document.createElement('li');
            emptyMessage.className = 'call-history-empty';
            emptyMessage.textContent = 'No recent calls found';
            historyList.appendChild(emptyMessage);
            return;
        }

        view.slice(0, 30).forEach((record) => {
            const receiver = record.receiver || record.callee;
            const isIncoming = receiver === username;
            const isMissed = record.type === 'Missed Call' || record.status === 'missed';
            const isDeclined = record.type === 'Declined Call' || record.status === 'rejected';
            const isCanceled = record.type === 'Call Canceled' || record.status === 'canceled';
            const contact = isIncoming ? record.caller : receiver;
            const logItem = document.createElement('li');
            logItem.className = `call-history-item${isIncoming ? ' is-incoming' : ' is-outgoing'}${isMissed ? ' is-missed' : ''}${isDeclined ? ' is-declined' : ''}${isCanceled ? ' is-canceled' : ''}`;

            const details = document.createElement('div');
            const direction = document.createElement('span');
            direction.className = 'call-history-direction';
            direction.textContent = isMissed ? 'Missed Call' : isDeclined ? 'Declined Call' : isCanceled ? 'Call Canceled' : isIncoming ? 'Incoming' : 'Outgoing';
            const contactName = document.createElement('div');
            contactName.className = 'call-history-contact';
            contactName.textContent = `with ${contact || 'Unknown'}`;
            details.append(direction, contactName);
            const callDate = record.endedAt?.toDate ? record.endedAt.toDate() : record.createdAt?.toDate?.();
            if (callDate) {
                const loggedAt = document.createElement('div');
                loggedAt.className = 'call-history-timestamp';
                loggedAt.textContent = callDate.toLocaleString();
                details.appendChild(loggedAt);
            }

            const duration = document.createElement('span');
            duration.className = 'call-history-duration';
            duration.textContent = isMissed || isDeclined || isCanceled ? '—' : record.duration || '0s';
            logItem.append(details, duration, codmCallBackButton(contact));
            historyList.appendChild(logItem);
        });
    };
    const showHistoryError = (error) => {
        console.error('Could not load video call history:', error);
        historyList.replaceChildren();
        const errorMessage = document.createElement('li');
        errorMessage.className = 'call-history-empty';
        errorMessage.textContent = 'Call history is unavailable';
        historyList.appendChild(errorMessage);
    };

    const calls = window.firebase.firestore().collection('calls');
    const unsubscribeOutgoing = calls.where('caller', '==', username).onSnapshot((snapshot) => {
        outgoingCalls = snapshot.docs.map((callDocument) => ({ id: callDocument.id, ...callDocument.data() }));
        renderCallHistory();
    }, showHistoryError);
    const unsubscribeIncoming = calls.where('callee', '==', username).onSnapshot((snapshot) => {
        incomingCalls = snapshot.docs.map((callDocument) => ({ id: callDocument.id, ...callDocument.data() }));
        renderCallHistory();
    }, showHistoryError);
    callHistoryUnsubscribe = () => {
        unsubscribeOutgoing();
        unsubscribeIncoming();
    };
}

function initGlobalCommunityChat() {
    const input = document.getElementById('chatInput');
    const sendButton = document.getElementById('sendChatBtn');
    const messagesContainer = document.getElementById('chatMessages');
    if (!input || !sendButton || !messagesContainer) return;
    input.placeholder = 'Type a message to the world... (v2)';

    if (!window.firebase || !window.firebase.firestore) {
        console.error('Global community chat is unavailable: Firebase Firestore is not initialized.');
        messagesContainer.textContent = 'Global chat is unavailable right now.';
        sendButton.disabled = true;
        return;
    }

    const db = window.firebase.firestore();
    let isSending = false;
    const sendMessage = async () => {
        const inputValueAtSend = input.value;
        const messageText = inputValueAtSend.trim();
        if (!messageText || isSending) return;

        const username = localStorage.getItem('codm_username') || currentUser || 'Gamer';
        isSending = true;
        sendButton.disabled = true;
        try {
            await db.collection('global_chat').add({
                user: username,
                text: messageText,
                timestamp: window.firebase.firestore.FieldValue.serverTimestamp()
            });
            if (input.value === inputValueAtSend) input.value = '';
        } catch (error) {
            console.error('Error sending global chat message:', error);
            alert('Could not send your message. Please try again.');
        } finally {
            isSending = false;
            sendButton.disabled = false;
        }
    };

    sendButton.addEventListener('click', sendMessage);
    input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            sendMessage();
        }
    });

    if (unsubscribeGlobalCommunityChat) unsubscribeGlobalCommunityChat();
    unsubscribeGlobalCommunityChat = db.collection('global_chat')
        .orderBy('timestamp', 'asc')
        .limitToLast(50)
        .onSnapshot((snapshot) => {
            messagesContainer.replaceChildren();

            if (snapshot.empty) {
                messagesContainer.textContent = 'No messages yet. Start the conversation!';
                return;
            }

            snapshot.forEach((messageDocument) => {
                const data = messageDocument.data();
                const senderName = typeof data.user === 'string' && data.user ? data.user : 'Unknown';
                const message = document.createElement('div');
                message.className = 'global-chat-message';

                const username = document.createElement('strong');
                username.textContent = `${senderName}: `;
                username.style.color = '#ff4757';
                const messageContent = document.createElement('div');
                messageContent.className = 'global-chat-message-content';
                messageContent.append(username, document.createTextNode(typeof data.text === 'string' ? data.text : ''));
                codmAttachReactions(messageContent, messageDocument.ref, data);
                message.append(codmWithPresenceDot(createChatAvatarElement(senderName), senderName), messageContent);
                messagesContainer.appendChild(message);
            });

            messagesContainer.scrollTop = messagesContainer.scrollHeight;
        }, (error) => {
            console.error('Error listening for global chat messages:', error);
            messagesContainer.textContent = 'Could not load global chat messages.';
        });
}

function showNotificationPopup(senderName, messageText) {
    const existingPopup = document.getElementById('globalNotificationPopup');
    if (existingPopup) {
        clearTimeout(existingPopup.dismissTimer);
        existingPopup.remove();
    }

    const popup = document.createElement('div');
    popup.id = 'globalNotificationPopup';
    popup.setAttribute('role', 'button');
    popup.setAttribute('tabindex', '0');
    popup.style.cssText = 'position: fixed; top: 20px; right: 20px; z-index: 100001; width: min(320px, calc(100% - 40px)); box-sizing: border-box; background: #1e293b; color: #f8fafc; padding: 12px 18px; border-radius: 8px; border-left: 4px solid #f43f5e; box-shadow: 0 10px 25px rgba(0,0,0,.5); display: flex; flex-direction: column; gap: 4px; cursor: pointer;';

    const heading = document.createElement('div');
    heading.textContent = 'New Message!';
    heading.style.cssText = 'font-size: 12px; font-weight: bold; color: #38bdf8;';

    const sender = document.createElement('div');
    sender.textContent = `You have a message from ${senderName}`;
    sender.style.cssText = 'font-size: 14px; font-weight: 600;';

    const preview = document.createElement('div');
    preview.textContent = messageText;
    preview.style.cssText = 'font-size: 12px; color: #94a3b8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;';

    popup.append(heading, sender, preview);

    const openMessage = () => {
        clearTimeout(popup.dismissTimer);
        popup.remove();
        switchTab('messages');
        openChat(senderName);
    };
    popup.addEventListener('click', openMessage);
    popup.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            openMessage();
        }
    });

    document.body.appendChild(popup);
    if (typeof popup.animate === 'function') {
        popup.animate(
            [{ opacity: 0, transform: 'translateX(18px)' }, { opacity: 1, transform: 'translateX(0)' }],
            { duration: 300, easing: 'ease-out' }
        );
    }

    popup.dismissTimer = setTimeout(() => popup.remove(), 4000);
}

function closeChat() {
    if (currentChatRoomId) clearChatTyping(currentChatRoomId);
    if (activeCallRef) endVideoCall();
    if (incomingCallUnsubscribe) incomingCallUnsubscribe();
    incomingCallUnsubscribe = null;
    setVideoCallStatus(getCurrentTranslation('callReady'));
    currentActiveChatFriend = null;
    currentChatRoomId = null;
    if (unsubscribeChatListener) {
        unsubscribeChatListener();
        unsubscribeChatListener = null;
    }
    if (unsubscribeChatRoomListener) {
        unsubscribeChatRoomListener();
        unsubscribeChatRoomListener = null;
    }

    let chatView = document.getElementById('activeChatView');
    let friendsView = document.getElementById('friendsListView');
    let typingIndicator = document.getElementById('typingIndicatorText');
    let typingIndicatorBox = document.getElementById('typingIndicatorBox');
    if (chatView) chatView.style.display = 'none';
    if (friendsView) friendsView.style.display = 'block';
    if (typingIndicator) typingIndicator.style.display = 'none';
    if (typingIndicatorBox) typingIndicatorBox.style.display = 'none';
}

function formatMessageContent(messageData) {
    const content = document.createDocumentFragment();

    if (typeof messageData.imageUrl === 'string') {
        const imageUrl = messageData.imageUrl;
        let safeImageUrl = imageUrl.startsWith('data:image/') && /^data:image\/(png|jpeg|gif|webp);base64,/i.test(imageUrl);
        try {
            safeImageUrl = safeImageUrl || new URL(imageUrl).protocol === 'https:';
        } catch {
            safeImageUrl = false;
        }

        if (safeImageUrl) {
            const image = document.createElement('img');
            image.src = imageUrl;
            image.alt = 'Shared image';
            image.loading = 'lazy';
            image.style.cssText = 'display: block; max-width: 100%; max-height: 220px; object-fit: contain; border-radius: 6px; margin-top: 4px; cursor: pointer;';
            image.addEventListener('click', () => window.open(imageUrl, '_blank', 'noopener,noreferrer'));
            content.appendChild(image);
        }
    }

    if (typeof messageData.text !== 'string' || !messageData.text) return content;

    const textContent = document.createElement('div');
    const urlPattern = /https?:\/\/[^\s<>"']+/gi;
    let lastIndex = 0;
    let match;

    const appendPlainText = (text) => {
        text.split('\n').forEach((line, index) => {
            if (index > 0) textContent.appendChild(document.createElement('br'));
            textContent.appendChild(document.createTextNode(line));
        });
    };

    while ((match = urlPattern.exec(messageData.text)) !== null) {
        appendPlainText(messageData.text.slice(lastIndex, match.index));

        const matchedUrl = match[0];
        const trailingPunctuation = matchedUrl.match(/[),.!?;:]+$/)?.[0] || '';
        const urlText = trailingPunctuation ? matchedUrl.slice(0, -trailingPunctuation.length) : matchedUrl;
        let parsedUrl;
        try {
            parsedUrl = new URL(urlText);
        } catch {
            appendPlainText(matchedUrl);
            lastIndex = urlPattern.lastIndex;
            continue;
        }

        if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
            appendPlainText(matchedUrl);
            lastIndex = urlPattern.lastIndex;
            continue;
        }

        const youtubeHost = parsedUrl.hostname === 'youtu.be' ||
            parsedUrl.hostname === 'youtube.com' ||
            parsedUrl.hostname.endsWith('.youtube.com');
        let videoId = '';
        if (youtubeHost) {
            if (parsedUrl.hostname === 'youtu.be') videoId = parsedUrl.pathname.split('/')[1] || '';
            else if (parsedUrl.pathname === '/watch') videoId = parsedUrl.searchParams.get('v') || '';
            else videoId = parsedUrl.pathname.match(/^\/(?:embed|shorts)\/([^/]+)/)?.[1] || '';
        }

        if (/^[\w-]{11}$/.test(videoId)) {
            textContent.appendChild(document.createElement('br'));
            const iframe = document.createElement('iframe');
            iframe.src = `https://www.youtube-nocookie.com/embed/${videoId}`;
            iframe.title = 'YouTube video';
            iframe.width = '100%';
            iframe.height = '150';
            iframe.loading = 'lazy';
            iframe.referrerPolicy = 'strict-origin-when-cross-origin';
            iframe.allowFullscreen = true;
            iframe.style.cssText = 'border: 0; border-radius: 6px; margin-top: 5px;';
            textContent.appendChild(iframe);
        } else {
            const link = document.createElement('a');
            link.href = parsedUrl.href;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.textContent = urlText;
            link.style.cssText = 'color: #38bdf8; text-decoration: underline;';
            textContent.appendChild(link);
        }

        if (trailingPunctuation) appendPlainText(trailingPunctuation);
        lastIndex = urlPattern.lastIndex;
    }

    appendPlainText(messageData.text.slice(lastIndex));
    content.appendChild(textContent);
    return content;
}

function loadChatMessages(friendUsername) {
    const chatUser = localStorage.getItem('codm_username') || currentUser;
    const chatId = currentChatRoomId || [chatUser, friendUsername].sort((firstName, secondName) => firstName.localeCompare(secondName)).join('_');
    currentChatRoomId = chatId;
    const container = document.getElementById('chatMessagesContainer');
    if (!container) return;

    container.replaceChildren();
    const loadingMessage = document.createElement('p');
    loadingMessage.textContent = getCurrentTranslation('loadingMessages');
    loadingMessage.style.cssText = 'color: #64748b; text-align: center; font-size: 12px;';
    container.appendChild(loadingMessage);

    if (!window.firebase || !window.firebase.firestore) {
        console.error('Firebase Firestore is not initialized!');
        container.textContent = getCurrentTranslation('chatUnavailable');
        return;
    }

    if (unsubscribeChatListener) unsubscribeChatListener();
    if (unsubscribeChatRoomListener) unsubscribeChatRoomListener();

    const db = window.firebase.firestore();
    unsubscribeChatRoomListener = db.collection('chats').doc(chatId).onSnapshot((roomDocument) => {
        const typingIndicator = document.getElementById('typingIndicatorText');
        const typingIndicatorBox = document.getElementById('typingIndicatorBox');
        if (!typingIndicator || !typingIndicatorBox) return;

        const roomData = roomDocument.exists ? roomDocument.data() : {};
        const loggedInUser = localStorage.getItem('codm_username') || currentUser || 'STEVEN';
        if (roomData.isTyping && roomData.typingUser && roomData.typingUser !== loggedInUser) {
            typingIndicator.textContent = roomData.typingUser + getCurrentTranslation('typingSuffix');
            typingIndicatorBox.style.display = 'flex';
        } else {
            typingIndicatorBox.style.display = 'none';
        }
    }, (error) => {
        console.error('Error listening to chat typing status:', error);
    });

    unsubscribeChatListener = db.collection('chats').doc(chatId).collection('messages')
        .orderBy('timestamp', 'asc')
        .onSnapshot((snapshot) => {
            container.replaceChildren();
            if (snapshot.empty) {
                const emptyMessage = document.createElement('p');
                emptyMessage.textContent = getCurrentTranslation('noMessages');
                emptyMessage.style.cssText = 'color: #64748b; text-align: center; font-size: 12px;';
                container.appendChild(emptyMessage);
                return;
            }

            snapshot.forEach((messageDoc) => {
                const message = messageDoc.data();
                const isCurrentUser = message.sender === chatUser;
                const messageRow = document.createElement('div');
                messageRow.className = `direct-chat-message${isCurrentUser ? ' is-own' : ' is-other'}`;
                const bubble = document.createElement('div');
                bubble.className = 'direct-chat-bubble';
                bubble.style.maxWidth = '75%';
                bubble.style.background = isCurrentUser ? '#ff4655' : '#1e293b';

                const sender = document.createElement('strong');
                sender.textContent = message.sender || getCurrentTranslation('unknownUser');
                sender.style.cssText = `font-size: 10px; display: block; color: ${isCurrentUser ? '#ffd9db' : '#94a3b8'};`;
                bubble.appendChild(sender);
                bubble.appendChild(formatMessageContent(message));
                codmAttachReactions(bubble, messageDoc.ref, message);
                const avatar = codmWithPresenceDot(createChatAvatarElement(message.sender || getCurrentTranslation('unknownUser')), message.sender);
                if (isCurrentUser) messageRow.append(bubble, avatar);
                else messageRow.append(avatar, bubble);
                container.appendChild(messageRow);
            });
            container.scrollTop = container.scrollHeight;
        }, (error) => {
            console.error('Error loading chat messages:', error);
            container.textContent = 'Could not load messages.';
        });
}

function clearChatTyping(roomId, typingUser = localStorage.getItem('codm_username') || currentUser) {
    clearTimeout(typingTimeout);
    typingTimeout = null;
    if (typingStatusRoomId === roomId && typingStatusUser === typingUser) {
        typingStatusRoomId = null;
        typingStatusUser = null;
    }
    if (!roomId || !typingUser || !window.firebase || !window.firebase.firestore) return;

    window.firebase.firestore().collection('chats').doc(roomId).set({
        typingUser: typingUser,
        isTyping: false
    }, { merge: true }).catch((error) => {
        console.error('Could not clear typing status:', error);
    });
}

async function sendChatMessageData(customPayload = null) {
    const input = document.getElementById('messageInput') || document.getElementById('chatMessageInput');
    const text = input ? input.value.trim() : '';
    if (!customPayload && !text) return false;

    if (!currentActiveChatFriend || !currentChatRoomId) {
        alert('Open a chat before sending a message.');
        return false;
    }
    const chatUser = localStorage.getItem('codm_username') || currentUser;
    if (!window.firebase || !window.firebase.firestore) {
        console.error('Firebase Firestore is not initialized!');
        alert('Messages are unavailable because Firestore is not initialized.');
        return false;
    }

    try {
        const messagePayload = customPayload ? { ...customPayload } : { text: text, imageUrl: null };
        messagePayload.sender = chatUser;
        messagePayload.timestamp = window.firebase.firestore.FieldValue.serverTimestamp();
        const chatDocument = window.firebase.firestore().collection('chats').doc(currentChatRoomId);
        const messageDocument = await chatDocument.collection('messages').add({
            ...messagePayload
        });
        await chatDocument.set({
            lastMessage: {
                id: messageDocument.id,
                sender: chatUser,
                text: messagePayload.text || '',
                imageUrl: messagePayload.imageUrl || null,
                timestamp: window.firebase.firestore.FieldValue.serverTimestamp()
            }
        }, { merge: true });
        codmNotifyMessagePush(currentChatRoomId, messageDocument.id, currentActiveChatFriend);
        if (!customPayload && input) input.value = '';
        return true;
    } catch (error) {
        console.error('Error sending message:', error);
        alert('Failed to send message.');
        return false;
    }
}

async function sendChatMessage() {
    await sendChatMessageData();
}

function handleMediaUpload(input) {
    const file = input && input.files && input.files[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
        alert('Please choose an image file.');
        input.value = '';
        return;
    }
    if (file.size > 700000) {
        alert('File is too large for a Firestore message. Please choose an image under 700 KB.');
        input.value = '';
        return;
    }

    const reader = new FileReader();
    reader.onload = async (event) => {
        const imageUrl = event.target.result;
        const sent = await sendChatMessageData({ imageUrl: imageUrl, text: '' });
        if (sent) input.value = '';
    };
    reader.onerror = () => {
        console.error('Could not read selected chat image.');
        alert('Could not read the selected image. Please try again.');
        input.value = '';
    };
    reader.readAsDataURL(file);
}

function showAppNotification(title, message, updateUrl = null) {
    let modal = document.getElementById('appNotificationModal');
    let titleEl = document.getElementById('notifTitle');
    let messageEl = document.getElementById('notifMessage');
    let actionButton = document.getElementById('notifActionBtn');

    if (titleEl) titleEl.textContent = title;
    if (messageEl) {
        messageEl.replaceChildren();
        String(message == null ? '' : message).split(/\r?\n/).forEach((line, idx) => {
            if (idx > 0) messageEl.appendChild(document.createElement('br'));
            messageEl.appendChild(document.createTextNode(line));
        });
    }

    if (updateUrl && actionButton) {
        actionButton.href = updateUrl;
        actionButton.style.display = 'inline-block';
    } else if (actionButton) {
        actionButton.style.display = 'none';
    }

    if (modal) modal.style.display = 'flex';
}

function closeAppNotification(event) {
    const notificationModal = document.getElementById('appNotificationModal');
    if (notificationModal) {
        notificationModal.style.display = 'none';
    } else {
        const clickEvent = event || window.event;
        const button = clickEvent && clickEvent.target;
        const banner = button && (button.closest('div[style*="position: fixed"]') || button.parentElement?.parentElement);
        if (banner) banner.style.display = 'none';
    }
    localStorage.setItem('seen_notice_' + SITE_VERSION, 'true');
}

// ================= SECURE LOGIN: PIN-protected names + one device per account =================
const ADMIN_NAME = 'STEVEN';
const NAME_RULE = /^[A-Za-z0-9_\-. ]{2,20}$/;
const SESSION_ID = (() => {
    let id = localStorage.getItem('codm_session_id');
    if (!id) { id = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('codm_session_id', id); }
    return id;
})();
let adminVerified = false;
let sessionWatchUnsub = null;
let loginFails = 0;
let loginLockUntil = 0;

function randomSalt() {
    const a = new Uint8Array(16); crypto.getRandomValues(a);
    return Array.from(a).map((b) => b.toString(16).padStart(2, '0')).join('');
}

const PIN_ITER = 600000; // OWASP guidance for PBKDF2-HMAC-SHA256
async function hashPin(pin, salt, iter) {
    if (!(window.crypto && crypto.subtle)) throw new Error('Secure login needs the app or HTTPS.');
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode(salt), iterations: iter || PIN_ITER, hash: 'SHA-256' }, key, 256);
    return Array.from(new Uint8Array(bits)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function askPin(title, hint, confirmMode) {
    return new Promise((resolve) => {
        const o = document.createElement('div');
        o.className = 'pin-overlay';
        o.innerHTML = '<div class="pin-box" role="dialog" aria-modal="true"><h3></h3><p></p>' +
            '<input type="password" class="pin-in" maxlength="24" autocomplete="off" placeholder="PIN (6+ characters)">' +
            (confirmMode ? '<input type="password" class="pin-in2" maxlength="24" autocomplete="off" placeholder="Repeat PIN">' : '') +
            '<div class="pin-err"></div><div class="pin-actions"><button type="button" class="pin-cancel">Cancel</button><button type="button" class="pin-ok">Continue</button></div></div>';
        o.querySelector('h3').textContent = title;
        o.querySelector('p').textContent = hint;
        document.body.appendChild(o);
        const a = o.querySelector('.pin-in'), b = o.querySelector('.pin-in2'), err = o.querySelector('.pin-err');
        const done = (v) => { o.remove(); resolve(v); };
        const submit = () => {
            if (a.value.length < 6) { err.textContent = 'PIN must be at least 6 characters.'; return; }
            if (b && a.value !== b.value) { err.textContent = 'PINs do not match.'; return; }
            done(a.value);
        };
        o.querySelector('.pin-ok').onclick = submit;
        o.querySelector('.pin-cancel').onclick = () => done(null);
        o.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') done(null); });
        a.focus();
    });
}

async function findExistingUser(db, name) {
    const exact = await db.collection('users').doc(name).get();
    if (exact.exists) return { id: name, data: exact.data() };
    const dup = await db.collection('users').where('usernameLower', '==', name.toLowerCase()).limit(1).get();
    if (!dup.empty) return { id: dup.docs[0].id, data: dup.docs[0].data() };
    return null;
}

async function handleLogin(event) {
    if (event && event.preventDefault) event.preventDefault();
    const inputEl = document.getElementById('usernameInput');
    const btn = document.getElementById('loginBtn');
    if (!inputEl) return;
    if (window.__codmOffline) { alert('You are offline. Connect to the internet to log in.'); return; }
    let name = inputEl.value.trim().replace(/\s+/g, ' ');
    if (!NAME_RULE.test(name)) { alert('Username must be 2-20 characters: letters, numbers, spaces, _ - .'); return; }
    if (Date.now() < loginLockUntil) { alert('Too many wrong PINs. Try again in a minute.'); return; }
    if (!window.firebase || !window.firebase.firestore) { alert('No connection. Please try again.'); return; }
    if (btn) btn.disabled = true;
    try {
        const db = window.firebase.firestore();
        const FV = window.firebase.firestore.FieldValue;
        const isAdminName = name.toUpperCase() === ADMIN_NAME;
        if (isAdminName) name = ADMIN_NAME;

        const existing = isAdminName ? null : await findExistingUser(db, name);
        if (existing) name = existing.id;
        const userSnap = await db.collection('users').doc(name).get();
        const userData = userSnap.exists ? userSnap.data() : {};
        if (codmAuthEnabled()) {
            // PIN is checked by the Worker, which returns a Firebase sign-in token (uid = username)
            if (!(await codmWorkerLogin(name, userData))) return;
        } else {
        const authRef = db.collection('userAuth').doc(name);
        const authSnap = await authRef.get();

        if (authSnap.exists) {
            const pin = await askPin('PIN for ' + name, 'This name is protected. Enter its PIN to continue.', false);
            if (pin === null) return;
            const a = authSnap.data();
            if (await hashPin(pin, a.salt, a.iter || 100000) !== a.hash) {
                loginFails += 1;
                if (loginFails >= 5) { loginLockUntil = Date.now() + 60000; loginFails = 0; }
                alert('Wrong PIN.');
                return;
            }
            loginFails = 0;
            if ((a.iter || 100000) < PIN_ITER) { // quietly upgrade older hashes on a successful login
                try {
                    const s2 = randomSalt();
                    await authRef.set({ salt: s2, hash: await hashPin(pin, s2, PIN_ITER), iter: PIN_ITER }, { merge: true });
                } catch (e) { /* locked-down rules may block updates: keep the existing hash */ }
            }
        } else {
            const last = userData.lastSeen && userData.lastSeen.toMillis ? userData.lastSeen.toMillis() : 0;
            const live = userData.activeSession && userData.activeSession.id !== SESSION_ID && Date.now() - last < 30000;
            if (live) { alert('This name is being used right now by another player. Please pick a different username.'); return; }
            const pin = await askPin('Create a PIN for ' + name, 'Nobody else can log in as ' + name + ' without this PIN. Do not forget it.', true);
            if (pin === null) return;
            const salt = randomSalt();
            await authRef.set({ salt, hash: await hashPin(pin, salt, PIN_ITER), iter: PIN_ITER, createdAt: FV.serverTimestamp() });
        }
        }

        // Claim the account: any other device logged in as this name is signed out automatically.
        await db.collection('users').doc(name).set({
            username: name,
            usernameLower: name.toLowerCase(),
            activeSession: { id: SESSION_ID, device: (navigator.userAgent || '').slice(0, 80), at: FV.serverTimestamp() }
        }, { merge: true });

        adminVerified = name === ADMIN_NAME;
        currentUser = name;
        localStorage.setItem('codm_username', name);
        localStorage.setItem('codm_auth', name + ':' + SESSION_ID);
        window.__codmKicked = false;
        saveUserSession(name);
        initializeAppView(name);
        showWelcomeToast('Successfully Logged In, ' + name + '!');
    } catch (error) {
        console.error('Login failed:', error);
        alert(error && error.code === 'permission-denied'
            ? 'Login is blocked by the server rules. The admin needs to update the Firestore rules.'
            : 'Login failed: ' + error.message);
    } finally {
        if (btn) btn.disabled = false;
    }
}

function forceLocalLogout(message) {
    window.__codmKicked = true;
    if (presenceHeartbeatInterval !== null) { clearInterval(presenceHeartbeatInterval); presenceHeartbeatInterval = null; }
    if (sessionWatchUnsub) { sessionWatchUnsub(); sessionWatchUnsub = null; }
    ['codm_username', 'active_user', 'codm_auth'].forEach((k) => localStorage.removeItem(k));
    adminVerified = false;
    alert(message);
    window.location.reload();
}

function watchOwnSession(username) {
    if (sessionWatchUnsub) sessionWatchUnsub();
    sessionWatchUnsub = window.firebase.firestore().collection('users').doc(username).onSnapshot((snap) => {
        const s = snap.exists ? snap.data().activeSession : null;
        if (s && s.id && s.id !== SESSION_ID) forceLocalLogout('This account was just opened on another device, so you were logged out here.');
    }, (e) => console.warn('Session watcher error:', e));
}

async function resumeSession() {
    const name = currentUser;
    const proven = localStorage.getItem('codm_auth') === name + ':' + SESSION_ID;
    if (proven) {
        if (codmAuthEnabled() && !(await codmHasAuthSession(name))) {
            ['codm_username', 'codm_auth'].forEach((k) => localStorage.removeItem(k));
            currentUser = '';
            showWelcomeToast('Please log in again to finish the security update.');
            return;
        }
        try {
            const snap = await window.firebase.firestore().collection('users').doc(name).get();
            const s = snap.exists ? snap.data().activeSession : null;
            if (s && s.id && s.id !== SESSION_ID) { forceLocalLogout('This account is active on another device. Please log in again.'); return; }
        } catch (e) { /* offline: continue */ }
        adminVerified = name === ADMIN_NAME;
        initializeAppView(name);
        return;
    }
    if (name.toUpperCase() === ADMIN_NAME) {
        localStorage.removeItem('codm_username');
        currentUser = '';
        showWelcomeToast('Please log in with your PIN.');
        return;
    }
    initializeAppView(name); // older accounts keep working until their next login
}

async function startPhoneVerification(phoneNumber) {
    const cleanPhone = typeof phoneNumber === 'string' ? phoneNumber.trim() : '';
    if (!cleanPhone) {
        alert('Please enter a valid phone number (e.g. +639XXXXXXXXX).');
        return { success: false, error: 'Missing phone number.' };
    }
    if (typeof window.sendPhoneVerificationCode !== 'function') {
        alert('Phone verification module is not loaded yet.');
        return { success: false, error: 'sendPhoneVerificationCode unavailable.' };
    }

    const guestSection = document.getElementById('guestView');
    const otpSection = document.getElementById('verificationView') || document.getElementById('otpView');
    if (guestSection) guestSection.style.display = 'none';
    if (otpSection) otpSection.style.display = 'block';

    const result = await window.sendPhoneVerificationCode(cleanPhone, 'recaptcha-container');
    if (!result || !result.success) {
        alert((result && result.error) || 'Could not send SMS verification code.');
    } else {
        showWelcomeToast(result.message || 'Verification code sent via SMS!');
    }
    return result;
}

async function handleVerifyOTP(event) {
    if (event && event.preventDefault) event.preventDefault();
    const otpEl = document.getElementById('otpInput');
    const verifyBtn = document.getElementById('verifyBtn');
    const otpVal = otpEl ? otpEl.value.trim() : '';

    if (window.confirmationResult && typeof window.verifyOtpCode === 'function') {
        if (!/^\d{6}$/.test(otpVal)) {
            alert('Please enter the 6-digit SMS verification code.');
            return;
        }
        if (verifyBtn) verifyBtn.disabled = true;
        try {
            const result = await window.verifyOtpCode(otpVal);
            if (result && result.success) {
                const otpSection = document.getElementById('verificationView') || document.getElementById('otpView');
                if (otpSection) otpSection.style.display = 'none';
                initializeAppView(currentUser);
                showWelcomeToast('Successfully Logged In, ' + currentUser + '!');
            } else {
                alert((result && result.error) || 'Invalid verification code.');
            }
        } finally {
            if (verifyBtn) verifyBtn.disabled = false;
        }
        return;
    }

    alert('SMS verification is not initialized yet. Please request a verification code first.');
}

async function handleLogout() {
    const username = localStorage.getItem('codm_username') || currentUser;
    if (username && window.firebase && window.firebase.firestore && !window.__codmKicked) {
        try {
            if (sessionWatchUnsub) { sessionWatchUnsub(); sessionWatchUnsub = null; }
            await window.firebase.firestore().collection('users').doc(username).set({
                status: 'offline',
                activeSession: window.firebase.firestore.FieldValue.delete(),
                lastActive: window.firebase.firestore.FieldValue.serverTimestamp()
            }, { merge: true });
        } catch (error) {
            console.error('Could not mark user offline during logout:', error);
            alert('You will be logged out, but your offline status could not be synced.');
        }
    }

    try { if (window.firebase && window.firebase.auth) await window.firebase.auth().signOut(); } catch (e) { /* ignore */ }
    localStorage.removeItem('codm_username');
    localStorage.removeItem('active_user');
    localStorage.removeItem('codm_auth');
    adminVerified = false;
    currentUser = '';
    window.__codmKicked = true;
    alert('Naka-log out na po kayo.');
    window.location.reload();
}

function initializeAppView(username) {
    let mainView = document.getElementById('mainFeed') || document.getElementById('appView');
    let guestSection = document.getElementById('guestView');
    let otpSection = document.getElementById('verificationView') || document.getElementById('otpView');

    if (guestSection) guestSection.style.display = 'none';
    if (otpSection) otpSection.style.display = 'none';
    if (mainView) mainView.style.display = 'block';

    let disp1 = document.getElementById('usernameDisplay');
    let disp2 = document.getElementById('profileUsername');
    let inputDisp = document.getElementById('newUsernameInput');

    if (disp1) disp1.innerText = username;
    if (disp2) disp2.innerText = username;
    if (inputDisp) inputDisp.value = username;

    window.dispatchEvent(new CustomEvent('codm:auth-change', { detail: username }));
    loadSavedProfileData();
    loadHomeChangelog();
    loadFriendsList();
    saveUserSession(username);
    initHeartbeatPresence();
    watchOwnSession(username);
    listenForIncomingVideoCalls();
    initGlobalMessageListener();
    streamLiveCallLogs(username);
    listenForGlobalAppUpdates();
    setTimeout(() => checkMyVideoReviewNotices(), 3800);

    const cctvCard = document.getElementById('homeCctvCard');
    if (isAdminUser()) {
        let adminTab = document.getElementById('adminTabBtn');
        if (adminTab) adminTab.style.display = 'inline-block';
        if (cctvCard) cctvCard.style.display = 'flex';
        
        // 🚀 Activate the live analytics data feed for Steven!
        streamLiveAdminAnalytics();
    } else if (cctvCard) {
        cctvCard.style.display = 'none';
    }
}

function isNewerAppVersion(candidateVersion, currentVersion) {
    const parseVersion = (version) => {
        const match = String(version).trim().match(/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/i);
        if (!match) return null;
        const prerelease = match[4] ? match[4].split('.') : [];
        if (prerelease.some((part) => /^\d+$/.test(part) && part.length > 1 && part.startsWith('0'))) return null;
        return {
            core: [Number(match[1]), Number(match[2]), Number(match[3])],
            prerelease
        };
    };
    const candidate = parseVersion(candidateVersion);
    const current = parseVersion(currentVersion);
    if (!candidate || !current) return false;

    for (let index = 0; index < candidate.core.length; index += 1) {
        if (candidate.core[index] !== current.core[index]) return candidate.core[index] > current.core[index];
    }
    if (candidate.prerelease.length === 0 || current.prerelease.length === 0) {
        return candidate.prerelease.length === 0 && current.prerelease.length > 0;
    }

    for (let index = 0; index < Math.max(candidate.prerelease.length, current.prerelease.length); index += 1) {
        const candidatePart = candidate.prerelease[index];
        const currentPart = current.prerelease[index];
        if (candidatePart === undefined) return false;
        if (currentPart === undefined) return true;
        if (candidatePart === currentPart) continue;

        const candidateIsNumeric = /^\d+$/.test(candidatePart);
        const currentIsNumeric = /^\d+$/.test(currentPart);
        if (candidateIsNumeric && currentIsNumeric) return Number(candidatePart) > Number(currentPart);
        if (candidateIsNumeric !== currentIsNumeric) return !candidateIsNumeric;
        return candidatePart > currentPart;
    }
    return false;
}

function listenForGlobalAppUpdates() {
    if (!window.firebase || !window.firebase.firestore) return;
    if (globalUpdateUnsubscribe) globalUpdateUnsubscribe();

    globalUpdateUnsubscribe = window.firebase.firestore()
        .collection('system_config').doc('app_version')
        .onSnapshot((snapshot) => {
            const banner = document.getElementById('globalUpdateBanner');
            const versionLabel = document.getElementById('updateVersionNumber');
            const descriptionLabel = document.getElementById('updateDescriptionText');
            const downloadButton = document.getElementById('downloadUpdateBtn');
            if (!banner || !versionLabel || !descriptionLabel || !downloadButton) return;

            const update = snapshot.exists ? snapshot.data() : null;
            if (!update || !isNewerAppVersion(update.version, SITE_VERSION)) {
                banner.style.display = 'none';
                return;
            }

            versionLabel.textContent = String(update.version);
            descriptionLabel.textContent = typeof update.description === 'string' && update.description.trim()
                ? update.description.trim()
                : 'A new update is available.';

            let downloadUrl = null;
            try {
                const parsedUrl = new URL(update.downloadUrl);
                if (parsedUrl.protocol === 'https:') downloadUrl = parsedUrl.href;
            } catch {
                downloadUrl = null;
            }
            downloadButton.hidden = !downloadUrl;
            
            // 🚀 ATOMIC INCREMENT TRIGGER LOGIC
            downloadButton.onclick = downloadUrl
                ? async () => {
                    console.log("Registering successful download metric payload...");

                    if (window.firebase) {
                        try {
                            await window.firebase.firestore().collection('system_config').doc('analytics').set({
                                apk_downloads: window.firebase.firestore.FieldValue.increment(1)
                            }, { merge: true });
                            
                            console.log("Download metric successfully synchronized online to the cloud dashboard!");
                        } catch (err) {
                            console.error("Failed to commit analytics telemetry: ", err);
                        }
                    }

                    window.open(downloadUrl, '_blank', 'noopener,noreferrer');
                }
                : null;
            banner.style.display = 'flex';
        }, (error) => {
            console.error('Could not listen for global app updates:', error);
        });
}

let manualUpdateCheckRunning = false;

async function manualCheckForUpdates() {
    if (manualUpdateCheckRunning) return;
    if (!window.firebase || !window.firebase.firestore || navigator.onLine === false) {
        alert('Update check unavailable offline.');
        return;
    }

    manualUpdateCheckRunning = true;
    showWelcomeToast('Checking for updates...');

    try {
        // source: 'server' makes this fail honestly when offline instead of answering from an old cache
        const snapshot = await window.firebase.firestore()
            .collection('system_config').doc('app_version').get({ source: 'server' });

        if (!snapshot.exists) {
            alert('No update information found.');
            return;
        }

        const update = snapshot.data() || {};
        if (!isNewerAppVersion(update.version, SITE_VERSION)) {
            alert('You are already running the latest version (' + SITE_VERSION + ').');
            return;
        }

        const description = typeof update.description === 'string' && update.description.trim()
            ? update.description.trim()
            : 'A new update is available.';

        // Only allow https download links (same rule as the update banner).
        let downloadUrl = null;
        try {
            const parsedUrl = new URL(update.downloadUrl);
            if (parsedUrl.protocol === 'https:') downloadUrl = parsedUrl.href;
        } catch {
            downloadUrl = null;
        }

        showAppNotification(
            'Update Available: v' + String(update.version),
            description,
            downloadUrl
        );
    } catch (error) {
        console.error('Update check failed:', error);
        alert('Could not check for updates. Please try again.');
    } finally {
        manualUpdateCheckRunning = false;
    }
}

function switchTab(tabName, event) {
    // Accept both 'home' and 'homeSection' style names
    const sectionId = String(tabName).endsWith('Section') ? String(tabName) : tabName + 'Section';
    const tabKey = sectionId.replace(/Section$/, '');

    // Block non-admins from entering the Admin section
    if (sectionId === 'adminSection' && !isAdminUser()) {
        alert('Access Denied: The Admin Panel is exclusively for Steven.');
        return;
    }

    const sections = [
        'homeSection', 'videosSection', 'profileSection', 'settingsSection',
        'creditsSection', 'termsSection', 'guidelinesSection', 'contactSection', 'adminSection', 'messagesSection', 'arcadeSection', 'gunsmithSection', 'lfgSection', 'clipsSection', 'partySection'
    ];

    sections.forEach(sec => {
        const el = document.getElementById(sec);
        if (el) el.style.display = 'none';
    });

    const target = document.getElementById(sectionId);
    if (target) {
        target.style.display = 'block';
        window.scrollTo(0, 0);
    }

    if (tabKey === 'home') loadGlobalVideos();
    if (window.Arcade) window.Arcade.onTab(tabKey);
    if (tabKey === 'clips' && window.CodmClips) window.CodmClips.onTab();
    if (tabKey === 'gunsmith' && window.CodmGunsmith) window.CodmGunsmith.onTab();
    if (tabKey === 'lfg' && window.CodmLfg) window.CodmLfg.onTab();
    if (window.CodmParty) window.CodmParty.onTab(tabKey);
    if (tabKey === 'messages') loadFriendsList();
    if (tabKey === 'settings') loadCurrentUserStatus();
    if (tabKey === 'admin' && typeof adminShowPanel === 'function') adminShowPanel('cctv');

    const buttons = document.querySelectorAll('.bottom-nav .nav-btn');
    buttons.forEach(btn => btn.classList.remove('active'));
    if (event && event.currentTarget) {
        event.currentTarget.classList.add('active');
    }
}

async function uploadGlobalVideo() {
    const titleInput = document.getElementById('videoTitleInput');
    const videoUrlInput = document.getElementById('globalVideoUrlInput') || document.getElementById('videoUrlInput');
    const statusText = document.getElementById('uploadStatus');
    const uploadBtn = document.getElementById('uploadShareBtn');
    const title = (titleInput ? titleInput.value.trim() : '') || 'CODM Short';
    const rawUrl = videoUrlInput ? videoUrlInput.value.trim() : '';
    let videoUrl;
    try {
        videoUrl = new URL(rawUrl);
    } catch (error) {
        alert('Please enter a valid GitHub Raw MP4 URL.');
        return;
    }
    const isRawGithubHost = videoUrl.hostname === 'raw.githubusercontent.com';
    const isGithubRawPath = videoUrl.hostname === 'github.com' &&
        /^\/[^/]+\/[^/]+\/raw\//i.test(videoUrl.pathname);
    if (videoUrl.protocol !== 'https:' || (!isRawGithubHost && !isGithubRawPath) ||
        !videoUrl.pathname.toLowerCase().endsWith('.mp4')) {
        alert('Please enter an HTTPS GitHub Raw link ending in .mp4.');
        return;
    }
    if (!window.firebase || !window.firebase.firestore) {
        if (statusText) {
            statusText.style.display = 'block';
            statusText.textContent = 'Firestore is unavailable.';
        }
        return;
    }

    if (statusText) {
        statusText.style.display = 'block';
        statusText.textContent = 'Preparing video...';
    }
    if (uploadBtn) uploadBtn.disabled = true;

    try {
        const username = localStorage.getItem('codm_username') || currentUser || 'Anonymous Gamer';
        if (statusText) statusText.textContent = 'Saving to global database...';
        await window.firebase.firestore().collection('globalVideos').add({
            title: title,
            videoUrl: videoUrl.href,
            uploader: username,
            createdAt: window.firebase.firestore.FieldValue.serverTimestamp()
        });

        if (statusText) statusText.textContent = 'Upload complete! Shared with the world!';
        titleInput.value = '';
        videoUrlInput.value = '';
        await loadGlobalVideos();
    } catch (error) {
        console.error('Could not share global video:', error);
        if (statusText) {
            statusText.textContent = 'Could not share video. Please try again.';
        }
    } finally {
        if (uploadBtn) uploadBtn.disabled = false;
    }
}

async function loadGlobalVideos() {
    const feeds = ['videoFeed', 'dynamicVideoFeed']
        .map((id) => document.getElementById(id))
        .filter(Boolean);
    if (!feeds.length) return;
    if (!window.firebase || !window.firebase.firestore) {
        feeds.forEach((feed) => {
            feed.textContent = 'Global videos are unavailable right now.';
        });
        return;
    }

    const message = (text, color) => {
        feeds.forEach((feed) => {
            const paragraph = document.createElement('p');
            paragraph.textContent = text;
            paragraph.style.cssText = `color: ${color}; font-size: 13px;`;
            feed.replaceChildren(paragraph);
        });
    };
    message('Loading Global Feed...', '#94a3b8');

    try {
        const snapshot = await window.firebase.firestore()
            .collection('globalVideos')
            .orderBy('createdAt', 'desc')
            .get();
        feeds.forEach((feed) => feed.replaceChildren());

        if (snapshot.empty) {
            message('No global videos have been shared yet.', '#94a3b8');
            return;
        }

        let renderedVideoCount = 0;
        snapshot.forEach((videoDocument) => {
            const video = videoDocument.data();
            if (video.reviewStatus === 'termination_review') return;
            let videoUrl;
            try {
                videoUrl = new URL(video.videoUrl);
            } catch (error) {
                console.error(`Global video ${videoDocument.id} has an invalid URL.`, error);
                return;
            }
            if (videoUrl.protocol !== 'https:' && videoUrl.protocol !== 'http:') {
                console.error(`Global video ${videoDocument.id} uses an unsupported URL protocol.`);
                return;
            }

            const isPinned = renderedVideoCount === 0;
            feeds.forEach((feed) => {
                const card = document.createElement('div');
                card.className = 'video-card';
                card.style.cssText = `margin: 15px 0; padding: 12px; background: #0f172a; border: ${isPinned ? '1px solid #ff4757' : '1px solid #334155'}; border-radius: 10px;`;

                if (isPinned) {
                    const pinnedLabel = document.createElement('div');
                    pinnedLabel.textContent = '📌 PINNED VIDEO';
                    pinnedLabel.style.cssText = 'color: #ff4757; font-weight: bold; font-size: 14px; margin-bottom: 8px;';
                    card.appendChild(pinnedLabel);
                }

                const title = document.createElement('h4');
                title.textContent = video.title || 'CODM Short';
                title.style.cssText = 'color: #f8fafc; font-size: 14px; margin: 0 0 4px;';

                const uploader = document.createElement('p');
                uploader.textContent = `Shared by ${video.uploader || 'Anonymous Gamer'}`;
                uploader.style.cssText = 'font-size: 11px; color: #94a3b8; margin: 0 0 10px;';

                const player = document.createElement('video');
                player.controls = true;
                player.playsInline = true;
                player.preload = 'metadata';
                player.src = videoUrl.href;
                player.style.cssText = 'width: 100%; max-height: 350px; border-radius: 6px; background: #000;';
                player.setAttribute('aria-label', title.textContent);

                const fallback = document.createElement('div');
                fallback.style.cssText = 'display: none; padding: 10px; background: #1e293b; border-radius: 6px; text-align: center; margin-top: 5px;';
                const fallbackMessage = document.createElement('p');
                fallbackMessage.textContent = 'Direct preview unavailable from this host.';
                fallbackMessage.style.cssText = 'color: #f87171; font-size: 12px; margin: 0 0 8px;';
                const directLink = document.createElement('a');
                directLink.href = videoUrl.href;
                directLink.target = '_blank';
                directLink.rel = 'noopener noreferrer';
                directLink.textContent = 'Open / Download Video File Directly';
                directLink.style.cssText = 'color: #38bdf8; font-size: 12px; font-weight: bold; text-decoration: underline;';
                fallback.append(fallbackMessage, directLink);

                player.addEventListener('error', () => {
                    player.style.display = 'none';
                    fallback.style.display = 'block';
                });

                const reportVideoBtn = document.createElement('button');
                reportVideoBtn.type = 'button';
                reportVideoBtn.textContent = '🚩 Report';
                reportVideoBtn.style.cssText = 'width:auto; margin:8px 0 0; padding:6px 12px; background:#0f172a; border:1px solid #334155; color:#fff; border-radius:8px; font-size:12px; cursor:pointer;';
                reportVideoBtn.addEventListener('click', () => window.reportPost(videoDocument.id, video.uploader, 'globalVideos', video.title));

                card.append(title, codmUploaderRow(video, uploader), player, codmVideoControls(player, videoUrl.href, { id: videoDocument.id, title: title.textContent, uploader: video.uploader || '' }), fallback, reportVideoBtn);
                feed.appendChild(card);
            });
            renderedVideoCount += 1;
        });

        if (!renderedVideoCount) {
            message('No playable global videos are available.', '#94a3b8');
        }
    } catch (error) {
        console.error('Could not load global videos:', error);
        message('Failed to load global video feed.', '#f87171');
    }
}

async function loadCurrentUserStatus() {
    const statusSelect = document.getElementById('profileStatusSelect');
    const username = localStorage.getItem('codm_username') || currentUser;
    if (!statusSelect || !username || !window.firebase || !window.firebase.firestore) return;

    try {
        const userDocument = await window.firebase.firestore().collection('users').doc(username).get();
        const status = userDocument.exists ? userDocument.data().status : 'online';
        if (['online', 'sleep', 'dnd'].includes(status)) statusSelect.value = status;
    } catch (error) {
        console.error('Error loading profile status:', error);
    }
}

async function setStatus(statusType) {
    const allowedStatuses = ['online', 'sleep', 'dnd'];
    if (!allowedStatuses.includes(statusType)) return;

    const username = localStorage.getItem('codm_username') || currentUser;
    if (!username || !window.firebase || !window.firebase.firestore) {
        console.error('Cannot update status: user or Firestore is unavailable.');
        return;
    }

    try {
        await window.firebase.firestore().collection('users').doc(username).set({
            username: username,
            status: statusType,
            lastUpdated: window.firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
        console.log('Status updated to:', statusType);
        showWelcomeToast('Status updated: ' + (statusType === 'dnd' ? 'Do Not Disturb' : statusType));
    } catch (error) {
        console.error('Failed to update status:', error);
        showWelcomeToast('Could not update status.');
        loadCurrentUserStatus();
    }
}

async function updateProfileUsername() {
    const inputEl = document.getElementById('newUsernameInput');
    if (!inputEl) return;
    const newName = inputEl.value.trim().replace(/\s+/g, ' ');
    const oldName = currentUser;
    if (!newName || newName === oldName) { alert('Enter a new username first.'); return; }
    if (!NAME_RULE.test(newName)) { alert('Username must be 2-20 characters: letters, numbers, spaces, _ - .'); return; }
    if (newName.toUpperCase() === ADMIN_NAME || oldName.toUpperCase() === ADMIN_NAME) { alert('The name STEVEN is reserved and cannot be changed or taken.'); return; }
    try {
        const db = window.firebase.firestore();
        const FV = window.firebase.firestore.FieldValue;
        if (await findExistingUser(db, newName)) { alert('That username is already taken.'); return; }
        if (codmAuthEnabled()) {
            // The Worker copies the PIN record and creates the new profile; you log in again with the new name
            await codmEnsureAuthSdk();
            const idToken = await window.firebase.auth().currentUser.getIdToken(true);
            const renamed = await codmAuthApi('rename', { name: oldName, to: newName, idToken });
            if (!renamed.ok) { alert(renamed.error === 'name_taken' ? 'That username is already taken.' : 'Could not change username.'); return; }
        } else {
        const oldAuth = await db.collection('userAuth').doc(oldName).get();
        if (oldAuth.exists) await db.collection('userAuth').doc(newName).set(oldAuth.data());
        await db.collection('users').doc(newName).set({
            username: newName, usernameLower: newName.toLowerCase(), status: 'online',
            activeSession: { id: SESSION_ID, device: (navigator.userAgent || '').slice(0, 80), at: FV.serverTimestamp() }
        }, { merge: true });
        }
        window.__codmKicked = true; // stop the old name from being marked online again
        await db.collection('users').doc(oldName).set({ status: 'offline', activeSession: FV.delete() }, { merge: true });
        localStorage.setItem('codm_username', newName);
        localStorage.setItem('codm_auth', newName + ':' + SESSION_ID);
        window.location.reload();
    } catch (error) {
        console.error('Rename failed:', error);
        alert('Could not change username: ' + error.message);
    }
}

function loadSavedProfileData() {
    const username = localStorage.getItem('codm_username') || currentUser || 'user';
    let savedAvatar = localStorage.getItem(`codm_profile_photo_${encodeURIComponent(username)}`) ||
        localStorage.getItem('codm_profile_photo') ||
        localStorage.getItem(`codmCinemaAvatar_${username}`) ||
        localStorage.getItem('codm_avatar');
    let avatarImg = document.getElementById('profileImageDisplay');
    let placeholder = document.getElementById('profileInitials');
    if (savedAvatar && avatarImg && placeholder) {
        updateLocalAvatarUI(savedAvatar);
    }
}

async function saveUserSession(username) {
    const trimmedName = typeof username === 'string' ? username.trim() : '';
    if (!trimmedName) return;

    currentUser = trimmedName;
    localStorage.setItem('codm_username', trimmedName);
    if (!window.firebase || !window.firebase.firestore) return;

    const avatarUrl = localStorage.getItem(`codmCinemaAvatar_${trimmedName}`) || localStorage.getItem('codm_avatar');
    const userDocument = window.firebase.firestore().collection('users').doc(trimmedName);
    try {
        const existingProfile = await userDocument.get();
        const profileData = {
            username: trimmedName,
            lastActive: window.firebase.firestore.FieldValue.serverTimestamp()
        };
        if (!existingProfile.exists || !existingProfile.data().status) {
            profileData.status = 'online';
        }
        if (avatarUrl && !avatarUrl.startsWith('data:')) profileData.avatarUrl = avatarUrl;

        await userDocument.set(profileData, { merge: true });
        console.log('User session registered in Firestore:', trimmedName);
    } catch (error) {
        console.error('Error registering user:', error);
    }
}

function initHeartbeatPresence() {
    const username = localStorage.getItem('codm_username') || currentUser;
    if (!username || !window.firebase || !window.firebase.firestore) return;

    const sendHeartbeat = () => {
        if (window.__codmOffline) return;
        window.firebase.firestore().collection('users').doc(username).set({
            status: 'online',
            lastSeen: window.firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true }).catch((error) => {
            console.error('Heartbeat error:', error);
        });
    };

    if (presenceHeartbeatInterval !== null) {
        clearInterval(presenceHeartbeatInterval);
    }
    sendHeartbeat();
    presenceHeartbeatInterval = setInterval(sendHeartbeat, 10000);
}

function updateLocalAvatarUI(imageDataUrl) {
    document.querySelectorAll('.user-avatar, #userProfileAvatar, #profileImageDisplay').forEach((avatar) => {
        avatar.style.backgroundImage = `url("${imageDataUrl}")`;
        avatar.style.backgroundSize = 'cover';
        avatar.style.backgroundPosition = 'center';
        if (avatar.id === 'profileImageDisplay') {
            avatar.src = imageDataUrl;
            avatar.style.display = 'block';
        }
    });

    const placeholder = document.getElementById('profileInitials');
    if (placeholder) placeholder.style.display = 'none';
}

function getChatAvatarSource(username) {
    const normalizedUsername = typeof username === 'string' ? username.trim() : '';
    if (!normalizedUsername) return '';

    const currentUsername = localStorage.getItem('codm_username') || currentUser;
    const localAvatar = normalizedUsername === currentUsername
        ? localStorage.getItem(`codm_profile_photo_${encodeURIComponent(normalizedUsername)}`) || localStorage.getItem('codm_profile_photo')
        : localStorage.getItem(`codmCinemaAvatar_${normalizedUsername}`);
    const profile = registeredUsers.find((user) => user.id === normalizedUsername || user.username === normalizedUsername);
    const candidate = localAvatar || profile?.avatarUrl || profile?.profileAvatar || '';

    if (typeof candidate !== 'string') return '';
    if (/^data:image\/(png|jpeg|gif|webp);base64,/i.test(candidate)) return candidate;
    try {
        const avatarUrl = new URL(candidate);
        return avatarUrl.protocol === 'https:' ? avatarUrl.href : '';
    } catch {
        return '';
    }
}

function createChatAvatarElement(username) {
    const displayName = typeof username === 'string' && username.trim() ? username.trim() : 'Unknown';
    const avatarSource = getChatAvatarSource(displayName);
    if (avatarSource) {
        const avatar = document.createElement('img');
        avatar.className = 'chat-message-avatar';
        avatar.src = avatarSource;
        avatar.alt = `${displayName} avatar`;
        avatar.loading = 'lazy';
        avatar.dataset.avatarUser = displayName;
        avatar.addEventListener('error', () => {
            avatar.replaceWith(createAvatarFallback(displayName));
        }, { once: true });
        return avatar;
    }
    return createAvatarFallback(displayName);
}

function createAvatarFallback(username) {
    const fallback = document.createElement('span');
    fallback.className = 'chat-message-avatar-fallback';
    fallback.dataset.avatarUser = username;
    fallback.textContent = username.charAt(0).toUpperCase() || '?';
    fallback.setAttribute('aria-label', `${username} avatar`);
    return fallback;
}

function refreshChatAvatarElements() {
    document.querySelectorAll('.chat-message-avatar[data-avatar-user], .chat-message-avatar-fallback[data-avatar-user]')
        .forEach((avatar) => {
            const username = avatar.dataset.avatarUser;
            const updatedAvatar = createChatAvatarElement(username);
            if (avatar.tagName === 'IMG' && updatedAvatar.tagName === 'IMG' && avatar.src === updatedAvatar.src) return;
            avatar.replaceWith(updatedAvatar);
        });
}

async function updateProfilePhoto() {
    const fileInput = document.getElementById('profileImageInput');
    const file = fileInput && fileInput.files && fileInput.files[0];
    if (!file) {
        alert('Please choose an image file first!');
        return;
    }

    if (file.size > 1024 * 1024) {
        alert('Please choose an image smaller than 1 MB.');
        return;
    }

    if (!file.type.startsWith('image/')) {
        alert('Please choose a valid image file.');
        return;
    }

    const username = localStorage.getItem('codm_username') || currentUser || 'STEVEN';
    let base64Image;
    try {
        base64Image = await new Promise((resolve, reject) => {
            const objectUrl = URL.createObjectURL(file);
            const img = new Image();
            img.onload = () => {
                try {
                    const maxDim = 256;
                    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
                    const canvas = document.createElement('canvas');
                    canvas.width = Math.max(1, Math.round(img.width * scale));
                    canvas.height = Math.max(1, Math.round(img.height * scale));
                    const ctx = canvas.getContext('2d');
                    if (!ctx) throw new Error('Canvas unavailable.');
                    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                    let quality = 0.8;
                    let dataUrl = canvas.toDataURL('image/jpeg', quality);
                    while (dataUrl.length > 100000 && quality > 0.45) {
                        quality -= 0.1;
                        dataUrl = canvas.toDataURL('image/jpeg', quality);
                    }
                    resolve(dataUrl);
                } catch (err) {
                    reject(err);
                } finally {
                    URL.revokeObjectURL(objectUrl);
                }
            };
            img.onerror = () => {
                URL.revokeObjectURL(objectUrl);
                reject(new Error('Could not read selected profile image.'));
            };
            img.src = objectUrl;
        });
    } catch (error) {
        console.error('Could not convert profile image for local storage:', error);
        alert('Could not read the selected image. Please try again.');
        return;
    }

    let savedLocally = false;
    try {
        localStorage.setItem(`codm_profile_photo_${encodeURIComponent(username)}`, base64Image);
        savedLocally = true;
    } catch (error) {
        console.error('Could not persist profile image in local storage:', error);
    }

    updateLocalAvatarUI(base64Image);
    refreshChatAvatarElements();
    if (!savedLocally) {
        alert('The photo is displayed, but browser storage is full, so it may not remain after closing the app.');
        return;
    }

    alert('Profile photo saved on this device. It will not sync to other devices.');
}

async function loadHomeChangelog() {
    const displayEl = document.getElementById('homeChangelogDisplay');
    if (!displayEl) return;

    let changelogText = '';
    try {
        if (window.firebase && window.firebase.firestore) {
            const changelogDocument = await window.firebase.firestore().collection('appConfig').doc('changelog').get();
            if (changelogDocument.exists && typeof changelogDocument.data().text === 'string') {
                changelogText = changelogDocument.data().text;
            }
        }
    } catch (error) {
        console.error('Could not load changelog from Firestore:', error);
    }

    if (changelogText) {
        try {
            localStorage.setItem('codm_changelog', changelogText);
        } catch (error) {
            console.error('Could not cache changelog locally:', error);
        }
    } else {
        changelogText = localStorage.getItem('codm_changelog') || '';
    }

    if (changelogText) {
        displayEl.removeAttribute('data-i18n');
        displayEl.innerText = changelogText;
    }
}

function showWelcomeToast(message) {
    let toast = document.getElementById('welcome-toast');
    let text = document.getElementById('welcome-text');
    if (!toast || !text) return;
    text.innerText = message;
    toast.style.display = 'block';
    toast.style.opacity = '1';
    setTimeout(() => {
        toast.style.opacity = '0';
        setTimeout(() => {
            toast.style.display = 'none';
        }, 300);
    }, 2500);
}

function closeModal(modalId) {
    let modal = document.getElementById(modalId);
    if (modal) modal.style.display = 'none';
}

function changeLanguage(lang) {
    const t = translations[lang];
    if (!t) {
        console.error('Cannot change language: unsupported language.');
        return;
    }

    localStorage.setItem('codmCinemaLang', lang);
    document.documentElement.lang = lang;

    document.querySelectorAll('[data-i18n]').forEach((element) => {
        const key = element.getAttribute('data-i18n');
        if (t[key]) element.textContent = t[key];
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((element) => {
        const key = element.getAttribute('data-i18n-placeholder');
        if (t[key]) element.placeholder = t[key];
    });

    const activeChatTitle = document.getElementById('activeChatTitle');
    if (activeChatTitle) {
        activeChatTitle.textContent = t.chatWith + ' ' + (currentActiveChatFriend || 'Friend');
    }

    console.log('Language changed to:', lang);
}

window.switchTab = switchTab;
window.setStatus = setStatus;
window.handleLogout = handleLogout;
window.startPhoneVerification = startPhoneVerification;
window.changeLanguage = changeLanguage;
window.updateProfileUsername = updateProfileUsername;
window.updateProfilePhoto = updateProfilePhoto;
window.saveUserSession = saveUserSession;
window.openChat = openChat;
window.closeChat = closeChat;
window.sendChatMessage = sendChatMessage;
window.sendChatMessageData = sendChatMessageData;
window.handleMediaUpload = handleMediaUpload;
window.filterUserDirectory = filterUserDirectory;
window.searchGlobalUsers = searchGlobalUsers;
window.addFriend = addFriend;
window.startCamera = startCamera;
window.startCall = startCall;
window.joinCall = joinCall;
window.startVideoCall = startVideoCall;
window.acceptIncomingCall = acceptIncomingCall;
window.handleAcceptCall = handleAcceptCall;
window.declineIncomingCall = declineIncomingCall;
window.endVideoCall = endVideoCall;
window.showVideoOverlay = showVideoOverlay;
window.hideVideoOverlay = hideVideoOverlay;
window.endCall = endVideoCall;
window.closeModal = closeModal;
window.closeAppNotification = closeAppNotification;
window.streamLiveAdminAnalytics = streamLiveAdminAnalytics;

// ==========================================
// SETTINGS: DARK MODE + RAM SAVER
// ==========================================
function applyDarkMode(isDark) {
    document.documentElement.classList.toggle('light-mode', !isDark);
}

function applyRamSaver(isOn) {
    document.body.classList.toggle('ram-saver', isOn);
}

function toggleDarkMode() {
    const toggle = document.getElementById('darkModeToggle');
    const isDark = toggle ? toggle.checked : true;
    applyDarkMode(isDark);
    try {
        localStorage.setItem('codm_dark_mode', isDark ? 'on' : 'off');
    } catch (error) {
        console.error('Could not save dark mode setting:', error);
    }
}

function toggleRamSaver() {
    const toggle = document.getElementById('ramSaverToggle');
    const isOn = toggle ? toggle.checked : false;
    applyRamSaver(isOn);
    try {
        localStorage.setItem('codm_ram_saver', isOn ? 'on' : 'off');
    } catch (error) {
        console.error('Could not save RAM saver setting:', error);
    }
}

window.addEventListener('DOMContentLoaded', () => {
    const darkToggle = document.getElementById('darkModeToggle');
    const ramToggle = document.getElementById('ramSaverToggle');
    const isDark = localStorage.getItem('codm_dark_mode') !== 'off';
    const ramOn = localStorage.getItem('codm_ram_saver') === 'on';
    if (darkToggle) darkToggle.checked = isDark;
    if (ramToggle) ramToggle.checked = ramOn;
    applyDarkMode(isDark);
    applyRamSaver(ramOn);
});

// ==========================================
// CONTACT FORM
// ==========================================
async function handleContactSubmit(event) {
    if (event && event.preventDefault) event.preventDefault();
    const sendButton = event && event.currentTarget;
    const nameInput = document.getElementById('contactName');
    const emailInput = document.getElementById('contactEmail');
    const messageInput = document.getElementById('contactMessage');
    const name = nameInput ? nameInput.value.trim() : '';
    const email = emailInput ? emailInput.value.trim() : '';
    const message = messageInput ? messageInput.value.trim() : '';

    if (!name || !email || !message) {
        alert('Please fill in your name, email, and message.');
        return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        alert('Please enter a valid email address.');
        return;
    }
    if (!window.firebase || !window.firebase.firestore) {
        showWelcomeToast('Messages are unavailable right now.');
        return;
    }

    if (sendButton) sendButton.disabled = true;
    try {
        await window.firebase.firestore().collection('contactMessages').add({
            name: name.slice(0, 100),
            email: email.slice(0, 200),
            message: message.slice(0, 2000),
            username: localStorage.getItem('codm_username') || currentUser || 'Guest',
            createdAt: window.firebase.firestore.FieldValue.serverTimestamp()
        });
        nameInput.value = '';
        emailInput.value = '';
        messageInput.value = '';
        showWelcomeToast('Message sent! Thank you.');
    } catch (error) {
        console.error('Could not send contact message:', error);
        showWelcomeToast('Could not send your message. Please try again.');
    } finally {
        if (sendButton) sendButton.disabled = false;
    }
}

// ==========================================
// DELETE ACCOUNT DATA
// ==========================================
async function handleDeleteAccount() {
    const username = localStorage.getItem('codm_username') || currentUser;
    if (!username) return;
    if (!confirm('Delete all your account data? This cannot be undone.')) return;

    if (presenceHeartbeatInterval !== null) {
        clearInterval(presenceHeartbeatInterval);
        presenceHeartbeatInterval = null;
    }

    try {
        if (window.firebase && window.firebase.firestore) {
            const db = window.firebase.firestore();
            const userRef = db.collection('users').doc(username);
            const friendsSnapshot = await userRef.collection('friends').get();
            const batch = db.batch();
            friendsSnapshot.forEach((friendDocument) => batch.delete(friendDocument.ref));
            batch.delete(userRef);
            await batch.commit();
        }
    } catch (error) {
        console.error('Could not delete account data:', error);
        alert('Could not delete your account data. Please try again.');
        initHeartbeatPresence();
        return;
    }

    ['codm_username', 'active_user', 'codm_profile_photo', 'codm_avatar', `codmCinemaAvatar_${username}`]
        .forEach((key) => localStorage.removeItem(key));
    currentUser = '';
    alert('Your account data has been deleted.');
    window.location.reload();
}

// ==========================================
// ADMIN PANEL (STEVEN ONLY)
// ==========================================
function isAdminUser() {
    const username = localStorage.getItem('codm_username') || currentUser || '';
    return adminVerified && username.toUpperCase() === ADMIN_NAME;
}

function openAdminModal(buildContent) {
    const modal = document.getElementById('changelogModal');
    const box = modal && modal.firstElementChild;
    if (!modal || !box) return null;
    box.replaceChildren();
    buildContent(box);
    modal.style.display = 'flex';
    return box;
}

// ✅ ADMIN ANALYTICS LIVE FEED STREAM PIPELINE (PLACED RIGHT NEXT TO ADMIN TOOLS)
function streamLiveAdminAnalytics() {
    if (!window.firebase) return;

    const countLabel = document.getElementById('totalDownloadsCount');
    if (!countLabel) return;

    console.log("Admin analytics monitoring loops successfully activated...");

    window.firebase.firestore().collection('system_config').doc('analytics')
        .onSnapshot((doc) => {
            if (doc.exists) {
                const analyticsData = doc.data();
                countLabel.innerText = analyticsData.apk_downloads || 0;
            } else {
                countLabel.innerText = "0";
            }
        }, (error) => {
            console.error("Analytics synchronization pipeline failed: ", error);
        });
}

// filter: undefined = every message, 'ban-appeal-form' = Ban Appeal Form, 'ban-contact' = From Banned User
async function openContactMessages(filter) {
    if (typeof filter !== 'string') filter = '';
    const inboxTitle = filter === 'ban-appeal-form' ? '⛔ Ban Appeal Forms'
        : filter === 'ban-contact' ? '⛔ From Banned Users'
        : '📬 Contact Us Messages';
    if (!isAdminUser()) {
        showWelcomeToast('Admin only.');
        return;
    }

    const box = openAdminModal((container) => {
        const title = document.createElement('h3');
        title.textContent = inboxTitle;
        title.style.cssText = 'color: #ff4655; margin: 0 0 12px;';

        const list = document.createElement('div');
        list.id = 'contactMessagesList';
        list.style.cssText = 'max-height: 50vh; overflow-y: auto; margin-bottom: 12px;';

        const closeButton = document.createElement('button');
        closeButton.type = 'button';
        closeButton.textContent = 'Close';
        closeButton.style.cssText = 'background: #475569;';
        closeButton.addEventListener('click', () => closeModal('changelogModal'));

        container.append(title, list, closeButton);
    });
    const list = document.getElementById('contactMessagesList');
    if (!box || !list) return;

    const showStatus = (text, color) => {
        const paragraph = document.createElement('p');
        paragraph.textContent = text;
        paragraph.style.cssText = `color: ${color}; font-size: 13px;`;
        list.replaceChildren(paragraph);
    };

    if (!window.firebase || !window.firebase.firestore) {
        showStatus('Firestore is unavailable.', '#f87171');
        return;
    }

    showStatus('Loading messages...', '#94a3b8');
    try {
        const snapshot = await window.firebase.firestore()
            .collection('contactMessages')
            .orderBy('createdAt', 'desc')
            .limit(filter ? 200 : 50)
            .get();
        const docs = snapshot.docs.filter((d) => !filter || d.data().source === filter);
        if (!docs.length) {
            showStatus('No messages yet.', '#94a3b8');
            return;
        }

        list.replaceChildren();
        docs.forEach((messageDocument) => {
            const data = messageDocument.data();
            const card = document.createElement('div');
            card.style.cssText = 'background: #0f172a; border: 1px solid #334155; border-radius: 8px; padding: 10px; margin-bottom: 8px;';

            const sender = document.createElement('strong');
            sender.textContent = `${data.name || 'Unknown'} (${data.email || 'no email'})`;
            sender.style.cssText = 'display: block; color: #f8fafc; font-size: 13px;';

            const when = document.createElement('span');
            when.textContent = data.createdAt && data.createdAt.toDate ? data.createdAt.toDate().toLocaleString() : '';
            when.style.cssText = 'display: block; color: #64748b; font-size: 11px; margin-bottom: 6px;';

            const body = document.createElement('p');
            body.textContent = data.message || '';
            body.style.cssText = 'color: #cbd5e1; font-size: 13px; margin: 0; white-space: pre-wrap; word-break: break-word;';

            if (data.source === 'ban-appeal-form' || data.source === 'ban-contact') {
                card.style.borderColor = '#f59e0b';
                const badge = document.createElement('span');
                badge.textContent = data.source === 'ban-appeal-form' ? '⛔ BAN APPEAL FORM' : '⛔ FROM BANNED USER';
                badge.style.cssText = 'display: inline-block; background: #f59e0b; color: #0f172a; font-size: 10px; font-weight: bold; padding: 2px 6px; border-radius: 4px; margin-bottom: 6px;';
                card.append(badge);
            }
            card.append(sender, when, body);
            if (data.source === 'ban-contact') {
                const decisionRow = document.createElement('div');
                decisionRow.style.cssText = 'display: flex; gap: 8px; margin-top: 10px; align-items: center;';
                const showResult = (text, color) => {
                    const note = document.createElement('span');
                    note.textContent = text;
                    note.style.cssText = `color: ${color}; font-size: 12px; font-weight: bold;`;
                    decisionRow.replaceChildren(note);
                };
                if (data.decision === 'accepted') showResult('✅ Accepted - user unbanned', '#22c55e');
                else if (data.decision === 'declined') showResult('❌ Declined - user told: still banned for "' + (data.declineReason || '') + '"', '#f87171');
                else {
                    const makeButton = (label, bg, decision) => {
                        const button = document.createElement('button');
                        button.type = 'button';
                        button.textContent = label;
                        button.style.cssText = `flex: 1; margin: 0; padding: 9px; border: none; border-radius: 6px; color: #fff; font-weight: bold; cursor: pointer; background: ${bg};`;
                        button.addEventListener('click', async () => {
                            if (!window.CodmBans || !window.CodmBans.decideBanContact) { showWelcomeToast('Ban system not ready.'); return; }
                            if (decision === 'accept' && !confirm('Unban ' + (data.username || 'this user') + ' now?')) return;
                            decisionRow.querySelectorAll('button').forEach((b) => { b.disabled = true; });
                            try {
                                const result = await window.CodmBans.decideBanContact(messageDocument.id, data.username, decision);
                                if (result.status === 'declined') showResult('❌ Declined - user told: still banned for "' + result.reason + '"', '#f87171');
                                else showResult('✅ Accepted - user unbanned', '#22c55e');
                            } catch (error) {
                                console.error('Decision failed:', error);
                                showWelcomeToast('Could not save the decision. Try again.');
                                decisionRow.querySelectorAll('button').forEach((b) => { b.disabled = false; });
                            }
                        });
                        return button;
                    };
                    decisionRow.append(makeButton('✅ Accept (unban)', '#22c55e', 'accept'), makeButton('❌ Decline', '#ef4444', 'decline'));
                }
                card.appendChild(decisionRow);
            }
            list.appendChild(card);
        });
    } catch (error) {
        console.error('Could not load contact messages:', error);
        showStatus('Could not load messages.', '#f87171');
    }
}

async function openAppVersionEditor() {
    if (!isAdminUser()) {
        showWelcomeToast('Admin only.');
        return;
    }

    const modal = document.getElementById('changelogEditorModal');
    const versionInput = document.getElementById('adminVersionInput');
    const descriptionInput = document.getElementById('adminDescInput');
    const downloadInput = document.getElementById('adminUrlInput');
    if (!modal || !versionInput || !descriptionInput || !downloadInput) return;

    modal.style.display = 'flex';
    appVersionModalTrigger = document.activeElement;
    if (modal.dataset.keyboardControlsBound !== 'true') {
        modal.dataset.keyboardControlsBound = 'true';
        modal.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                closeAppVersionEditor();
                return;
            }
            if (event.key !== 'Tab') return;

            const focusable = Array.from(modal.querySelectorAll('input:not([disabled]), textarea:not([disabled]), button:not([disabled])'))
                .filter((element) => !element.hidden);
            if (focusable.length === 0) return;
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        });
    }
    versionInput.value = SITE_VERSION;
    descriptionInput.value = '';
    downloadInput.value = '';
    versionInput.focus();

    if (!window.firebase || !window.firebase.firestore) {
        showWelcomeToast('Firestore is unavailable.');
        return;
    }

    try {
        const snapshot = await window.firebase.firestore()
            .collection('system_config').doc('app_version').get();
        if (!snapshot.exists) return;

        const data = snapshot.data();
        versionInput.value = data.version || SITE_VERSION;
        descriptionInput.value = data.description || '';
        downloadInput.value = data.downloadUrl || '';
    } catch (error) {
        console.error('Could not load current app version settings:', error);
        showWelcomeToast('Could not load the current update settings.');
    }
}

function closeAppVersionEditor() {
    const modal = document.getElementById('changelogEditorModal');
    if (modal) modal.style.display = 'none';
    if (appVersionModalTrigger && appVersionModalTrigger.isConnected) appVersionModalTrigger.focus();
    appVersionModalTrigger = null;
}

async function publishAppVersionUpdate() {
    if (!isAdminUser()) {
        showWelcomeToast('Admin only.');
        return;
    }

    const versionInput = document.getElementById('adminVersionInput');
    const descriptionInput = document.getElementById('adminDescInput');
    const downloadInput = document.getElementById('adminUrlInput');
    const saveButton = document.getElementById('saveChangelogBtn');
    const version = versionInput?.value.trim() || '';
    const description = descriptionInput?.value.trim() || '';
    const rawDownloadUrl = downloadInput?.value.trim() || '';

    if (!isNewerAppVersion(version, SITE_VERSION)) {
        alert(`Enter a valid version newer than ${SITE_VERSION}.`);
        return;
    }
    if (!description) {
        alert('Enter a description for the update.');
        descriptionInput?.focus();
        return;
    }

    let downloadUrl;
    try {
        const parsedUrl = new URL(rawDownloadUrl);
        if (parsedUrl.protocol !== 'https:' || parsedUrl.username || parsedUrl.password ||
            !parsedUrl.pathname.toLowerCase().endsWith('.apk')) {
            throw new Error('APK link must be HTTPS and end in .apk.');
        }
        downloadUrl = parsedUrl.href;
    } catch {
        alert('Enter a valid HTTPS link to an .apk file.');
        downloadInput?.focus();
        return;
    }

    if (!window.firebase || !window.firebase.firestore) {
        showWelcomeToast('Firestore is unavailable.');
        return;
    }

    if (saveButton) {
        saveButton.disabled = true;
        saveButton.textContent = 'Publishing...';
    }
    try {
        await window.firebase.firestore().collection('system_config').doc('app_version').set({
            version,
            description,
            downloadUrl,
            updatedBy: localStorage.getItem('codm_username') || currentUser,
            updatedAt: window.firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
        closeAppVersionEditor();
        showWelcomeToast('Update published. Devices will receive the new version notice.');
    } catch (error) {
        console.error('Could not publish app version update:', error);
        showWelcomeToast('Could not publish the update. Check Firestore permissions and network.');
    } finally {
        if (saveButton) {
            saveButton.disabled = false;
            saveButton.textContent = 'Publish Update';
        }
    }
}

function openChangelogEditor() {
    if (!isAdminUser()) {
        showWelcomeToast('Admin only.');
        return;
    }

    openAdminModal((container) => {
        const title = document.createElement('h3');
        title.textContent = '📝 Changelog Editor';
        title.style.cssText = 'color: #ff4655; margin: 0 0 12px;';

        const editor = document.createElement('textarea');
        editor.id = 'changelogEditorInput';
        editor.rows = 8;
        editor.value = localStorage.getItem('codm_changelog') || '';
        editor.placeholder = 'Type the latest app changes here...';
        editor.style.cssText = 'width: 100%; background: #0f172a; border: 1px solid #334155; color: #fff; padding: 10px; border-radius: 8px; font-size: 13px; resize: vertical; box-sizing: border-box; margin-bottom: 10px;';

        const saveButton = document.createElement('button');
        saveButton.type = 'button';
        saveButton.textContent = 'Publish Changelog';
        saveButton.addEventListener('click', () => saveChangelog(editor.value, saveButton));

        const cancelButton = document.createElement('button');
        cancelButton.type = 'button';
        cancelButton.textContent = 'Cancel';
        cancelButton.style.cssText = 'background: #475569; margin-top: 8px;';
        cancelButton.addEventListener('click', () => closeModal('changelogModal'));

        container.append(title, editor, saveButton, cancelButton);
    });
}

async function saveChangelog(text, saveButton) {
    const changelogText = text.trim();
    if (!changelogText) {
        alert('Changelog cannot be empty.');
        return;
    }

    try {
        localStorage.setItem('codm_changelog', changelogText);
    } catch (error) {
        console.error('Could not cache changelog locally:', error);
    }

    if (saveButton) saveButton.disabled = true;
    let syncedToCloud = false;
    try {
        if (window.firebase && window.firebase.firestore) {
            await window.firebase.firestore().collection('appConfig').doc('changelog').set({
                text: changelogText,
                updatedBy: localStorage.getItem('codm_username') || currentUser,
                updatedAt: window.firebase.firestore.FieldValue.serverTimestamp()
            });
            syncedToCloud = true;
        }
    } catch (error) {
        console.error('Could not publish changelog:', error);
    }

    if (saveButton) saveButton.disabled = false;
    closeModal('changelogModal');
    await loadHomeChangelog();
    showWelcomeToast(syncedToCloud ? 'Changelog published to everyone!' : 'Saved on this device only (cloud sync failed).');
}

let pingHistory = [];

async function checkCctvPing() {
  if (!cctvSettings.enabled || !isAdminUser()) return;
  const pingText = document.getElementById('pingText');
  const pingDot = document.getElementById('pingDot');
  const offlinePopup = document.getElementById('cctvOfflinePopup');
  const rawCheckUrl = (cctvSettings.streamCheckUrl || '').trim();
  if (!rawCheckUrl) {
    if (pingDot) pingDot.style.background = '#64748b';
    if (pingText) pingText.innerText = 'No URL configured';
    return;
  }
  let checkUrl;
  try {
    checkUrl = new URL(rawCheckUrl);
    if (checkUrl.protocol !== 'http:' && checkUrl.protocol !== 'https:') throw new Error('Invalid protocol');
  } catch {
    if (pingDot) pingDot.style.background = '#64748b';
    if (pingText) pingText.innerText = 'Invalid URL configured';
    return;
  }
  checkUrl.searchParams.set('t', String(Date.now()));
  const startTime = performance.now();
  const currentTime = new Date().toLocaleTimeString();

  try {
    await fetch(checkUrl.href, { 
      method: 'GET', 
      mode: 'no-cors' 
    });
    const latency = Math.round(performance.now() - startTime);
    
    if (offlinePopup) offlinePopup.style.display = 'none';
    if (pingDot) pingDot.style.background = latency > 500 ? '#eab308' : '#22c55e';
    if (pingText) pingText.innerText = `${latency} ms (Online)`;

    pingHistory.push({ time: currentTime, latency: latency, status: 'ONLINE' });
    if (pingHistory.length > 20) pingHistory.shift();
    updatePingLogsUI();
  } catch (error) {
    console.warn("CCTV Stream unreachable", error);
    if (pingDot) pingDot.style.background = '#ef4444';
    if (pingText) pingText.innerText = 'Offline';
    if (offlinePopup) offlinePopup.style.display = 'flex';

    pingHistory.push({ time: currentTime, latency: 0, status: 'OFFLINE' });
    if (pingHistory.length > 20) pingHistory.shift();
    updatePingLogsUI();
  }
}

// Run once on load, then every 10 seconds
window.addEventListener('DOMContentLoaded', () => {
  startCctvSettingsListener();
});

function updatePingLogsUI() {
  adminRefreshCctvStatus();
  const pingLogContainer = document.getElementById('pingLogContainer');
  const avgPingText = document.getElementById('avgPingText');

  if (!pingLogContainer || !avgPingText) return;

  pingLogContainer.replaceChildren();
  let validLatencies = [];

  pingHistory.forEach(log => {
    const item = document.createElement('div');
    item.style.display = 'flex';
    item.style.justifyContent = 'space-between';

    const timeSpan = document.createElement('span');
    timeSpan.style.color = '#64748b';
    timeSpan.textContent = `[${log.time}]`;

    const statusSpan = document.createElement('span');
    if (log.status === 'OFFLINE') {
      statusSpan.style.color = '#ef4444';
      statusSpan.style.fontWeight = 'bold';
      statusSpan.textContent = 'Connection Lost';
    } else {
      validLatencies.push(log.latency);
      statusSpan.style.color = log.latency > 500 ? '#eab308' : '#22c55e';
      statusSpan.textContent = `Latency: ${log.latency} ms`;
    }
    item.append(timeSpan, statusSpan);
    pingLogContainer.appendChild(item);
  });

  // Calculate rolling average safely
  if (validLatencies.length > 0) {
    const avg = Math.round(validLatencies.reduce((a, b) => a + b, 0) / validLatencies.length);
    avgPingText.innerText = `Avg: ${avg} ms`;
  } else {
    avgPingText.innerText = `Avg: -- ms`;
  }
}

function extractYouTubeId(rawUrl) {
    try {
        const u = new URL(rawUrl);
        const host = u.hostname.replace(/^(www|m)\./, '');
        let id = '';
        if (host === 'youtu.be') id = u.pathname.slice(1, 12);
        else if (host === 'youtube.com') {
            if (u.pathname === '/watch') id = u.searchParams.get('v') || '';
            else id = u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{11})/)?.[1] || '';
        }
        return /^[\w-]{11}$/.test(id) ? id : '';
    } catch {
        return '';
    }
}

function buildLazyYouTubeHtml(videoId, label) {
    const safeId = escapeFeedHtml(videoId);
    const safeLabel = escapeFeedHtml(label || 'Play YouTube video');
    return `
        <button type="button" class="yt-lazy-card" data-yt-id="${safeId}" aria-label="${safeLabel}"
                style="position:relative; width:100%; height:220px; padding:0; margin:0; border:0; border-radius:8px; overflow:hidden; background:#000; cursor:pointer; display:block;">
            <img src="https://i.ytimg.com/vi/${safeId}/hqdefault.jpg" alt="${safeLabel}"
                 loading="lazy" decoding="async"
                 style="width:100%; height:100%; object-fit:cover; display:block;">
            <span style="position:absolute; inset:0; display:flex; align-items:center; justify-content:center; background:rgba(0,0,0,0.35); color:#fff; font-weight:bold; font-size:14px;">
                ▶ Tap to Play
            </span>
        </button>
    `;
}

let unsubscribePostsFeed = null;

function renderGlobalVideoFeed() {
    const feedContainer = document.getElementById('globalVideoFeed');
    if (!feedContainer) return;
    let postsList = Array.isArray(window.__codmCachedPosts) ? window.__codmCachedPosts.slice() : [];
    if (!postsList.length) {
        feedContainer.dataset.signature = '';
        feedContainer.innerHTML = '<p style="color: #94a3b8; text-align: center; padding: 20px;">No video posts yet. Be the first to share one above!</p>';
        return;
    }
        const activeSource = window.__codmFeedSource || 'global';
        const followingList = Array.isArray(window.__codmFollowing) ? window.__codmFollowing : [];
        const activeQuery = (document.getElementById('feedSearchInput')?.value || '').trim().toLowerCase();
        const activeTag = window.__codmActiveFeedTag || 'all';
        postsList = postsList.filter((p) => {
            if (activeSource === 'following' && !followingList.includes(p.user || '')) return false;
            const matchesTag = activeTag === 'all' || (p.tag || '').toLowerCase() === activeTag.toLowerCase();
            if (!matchesTag) return false;
            if (!activeQuery) return true;
            const hay = [p.user || '', p.caption || '', p.tag || ''].join(' ').toLowerCase();
            return hay.includes(activeQuery);
        });

        if (postsList.length === 0) {
            feedContainer.dataset.signature = '';
            closeAllCommentListeners();
            const emptyText = activeSource === 'following' && followingList.length === 0
                ? 'You are not following any creators yet. Tap + Follow on any post!'
                : 'No matching clips found.';
            feedContainer.innerHTML = `<p style="color: #94a3b8; text-align: center; padding: 20px;">${emptyText}</p>`;
            return;
        }

        const signature = [activeSource, followingList.join(','), activeTag, activeQuery, ...postsList.map((p) => [p.id, p.videoUrl || '', p.user || '', p.caption || ''].join('|'))].join(';;');
        if (feedContainer.dataset.signature === signature && feedContainer.querySelector('.post-card')) {
            updateFeedCardsInPlace(feedContainer, postsList);
            return;
        }
        feedContainer.dataset.signature = signature;
        closeAllCommentListeners();
        feedContainer.innerHTML = '';

        postsList.forEach((post) => {
            const postId = post.id;
            const likesCount = (post.likes || []).length;

            // Handle YouTube vs Direct Video Embed
            let mediaElement = '';
            const videoUrl = post.videoUrl || '';
            
            const ytId = extractYouTubeId(videoUrl);
            if (ytId) {
                mediaElement = buildLazyYouTubeHtml(ytId, post.caption);
            } else if (videoUrl.includes('youtube.com') || videoUrl.includes('youtu.be')) {
                mediaElement = `<iframe src="${escapeFeedHtml(videoUrl)}" loading="lazy" style="width: 100%; height: 220px; border: none; border-radius: 8px;" allowfullscreen></iframe>`;
            } else {
                mediaElement = `<video src="${escapeFeedHtml(videoUrl)}" controls preload="none" playsinline style="width: 100%; max-height: 250px; border-radius: 8px; background: #000; display: block;"></video>`;
            }

            // Construct Post Card
            const postCard = document.createElement('div');
            postCard.className = 'post-card';
            postCard.dataset.postId = postId;
            postCard.style.cssText = 'background: #1e293b; padding: 15px; border-radius: 12px; border: 1px solid #334155; margin-bottom: 15px;';

            postCard.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px;">
                    <span style="font-weight: bold; color: #f8fafc;">${escapeFeedHtml(post.user || 'STEVEN')}</span>
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <button type="button" class="follow-creator-btn" data-creator="${escapeFeedHtml(post.user || '')}" style="display:none;"></button>
                        <span style="font-size: 11px; color: #64748b;">Shared Clip</span>
                    </div>
                </div>
                <p style="margin: 0 0 10px 0; font-size: 14px; color: #cbd5e1;">${escapeFeedHtml(post.caption || 'Check out this video!')}</p>
                <div style="margin-bottom: 12px; border-radius: 8px; overflow: hidden; background: #000;">
                    ${mediaElement}
                </div>

                <!-- Interactive Action Buttons -->
                <div style="display: flex; gap: 8px; margin-top: 10px;">
                    <button class="like-btn-action" style="flex: 1; background: #0f172a; border: 1px solid #334155; color: #fff; padding: 8px; border-radius: 8px; cursor: pointer;">
                        ❤️ ${likesCount}
                    </button>
                    <button class="comment-btn-action" style="flex: 1; background: #0f172a; border: 1px solid #334155; color: #fff; padding: 8px; border-radius: 8px; cursor: pointer;">
                        💬 Comments
                    </button>
                    <button class="share-btn-action" style="flex: 1; background: #0f172a; border: 1px solid #334155; color: #fff; padding: 8px; border-radius: 8px; cursor: pointer;">
                        ↗️ Share
                    </button>
                    <button class="report-btn-action" style="flex: 1; background: #0f172a; border: 1px solid #334155; color: #fff; padding: 8px; border-radius: 8px; cursor: pointer;">
                        🚩 Report
                    </button>
                    ${window.CodmOverlay && window.CodmOverlay.available ? '<button class="popout-btn-action" style="flex: 1; background: #0f172a; border: 1px solid #334155; color: #fff; padding: 8px; border-radius: 8px; cursor: pointer;">🪟 Pop out</button>' : ''}
                </div>
            `;

            const lazyYt = postCard.querySelector('.yt-lazy-card');
            if (lazyYt) {
                lazyYt.addEventListener('click', () => {
                    const id = lazyYt.dataset.ytId;
                    const iframe = document.createElement('iframe');
                    iframe.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1`;
                    iframe.title = post.caption || 'YouTube video';
                    iframe.style.cssText = 'width:100%; height:220px; border:none; border-radius:8px; display:block;';
                    iframe.allow = 'autoplay; encrypted-media; picture-in-picture';
                    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
                    iframe.allowFullscreen = true;
                    lazyYt.replaceWith(iframe);
                }, { once: true });
            }

            // Attach event listeners safely
            const likeBtn = postCard.querySelector('.like-btn-action');
            const commentBtn = postCard.querySelector('.comment-btn-action');
            const shareBtn = postCard.querySelector('.share-btn-action');

            renderLikeButton(likeBtn, post.likes);
            renderCommentButton(commentBtn, post.commentCount);
            if (likeBtn) likeBtn.addEventListener('click', () => window.toggleLike(postId));
            if (commentBtn) commentBtn.addEventListener('click', () => window.toggleComments(postId));
            if (shareBtn) shareBtn.addEventListener('click', () => window.sharePost(postId, post));

            const popoutBtn = postCard.querySelector('.popout-btn-action');
            if (popoutBtn) popoutBtn.addEventListener('click', () => window.CodmOverlay.popOut(videoUrl, post.caption || 'CodmCinema'));

            const reportBtn = postCard.querySelector('.report-btn-action');
            if (reportBtn) reportBtn.addEventListener('click', () => window.reportPost(postId, post.user, 'posts', post.caption));
            const followBtn = postCard.querySelector('.follow-creator-btn');
            if (followBtn && window.CodmFollow) window.CodmFollow.bindButton(followBtn, post.user || '');

            feedContainer.appendChild(postCard);
            if (openCommentPanels.has(postId)) openCommentsPanel(postCard, postId);
        });
}

function loadGlobalVideoFeed(forceResubscribe = false) {
    if (!forceResubscribe && unsubscribePostsFeed && Array.isArray(window.__codmCachedPosts)) {
        renderGlobalVideoFeed();
        return;
    }

    const firestore = window.db || (window.firebase && window.firebase.firestore && window.firebase.firestore());
    if (!firestore) {
        console.warn("Firestore not ready yet for video feed.");
        return;
    }

    const feedContainer = document.getElementById('globalVideoFeed');
    if (!feedContainer) {
        console.error("Error: #globalVideoFeed container element not found in HTML!");
        return;
    }

    if (unsubscribePostsFeed) {
        unsubscribePostsFeed();
        unsubscribePostsFeed = null;
    }

    console.log("Listening to Firestore 'posts' collection...");

    unsubscribePostsFeed = firestore.collection('posts').onSnapshot((snapshot) => {
        console.log(`Firestore snapshot received. Total posts: ${snapshot.size}`);

        if (snapshot.empty) {
            window.__codmCachedPosts = [];
            renderGlobalVideoFeed();
            return;
        }

        let postsList = [];
        snapshot.forEach((doc) => {
            postsList.push({ id: doc.id, ...doc.data() });
        });

        postsList = postsList.filter((p) => p.reviewStatus !== 'termination_review');

        // Sort client-side by timestamp (newest first)
        postsList.sort((a, b) => {
            const timeA = a.timestamp && typeof a.timestamp.toMillis === 'function' ? a.timestamp.toMillis() : 0;
            const timeB = b.timestamp && typeof b.timestamp.toMillis === 'function' ? b.timestamp.toMillis() : 0;
            return timeB - timeA;
        });

        window.__codmCachedPosts = postsList;
        renderGlobalVideoFeed();
    }, (error) => {
        console.error("Firestore snapshot error:", error);
    });
}
window.renderGlobalVideoFeed = renderGlobalVideoFeed;

// Auto-run feed loader when page is ready
window.addEventListener('DOMContentLoaded', loadGlobalVideoFeed);

// Store pending upload values globally (single declaration)
window.pendingVideoUrl = '';
window.pendingVideoFile = null;

// Yes Button Action: Saves post to Firestore
window.confirmUploadYes = async function() {
    if (!window.pendingVideoFile && !window.pendingVideoUrl) return;

    const firestore = window.db || (window.firebase && window.firebase.firestore && window.firebase.firestore());
    const storage = window.firebase && window.firebase.storage && window.firebase.storage();
    const username = localStorage.getItem('codm_username') || 'STEVEN';
    const modal = document.getElementById('uploadPreviewModal');

    try {
        let finalVideoUrl = window.pendingVideoUrl;

        // If a local file was selected from phone storage, upload it to Firebase Storage first
        if (window.pendingVideoFile) {
            const file = window.pendingVideoFile;
            const fileRef = storage.ref().child(`posts/${Date.now()}_${file.name}`);
            
            // Upload file
            const uploadSnapshot = await fileRef.put(file);
            // Get public downloadable URL
            finalVideoUrl = await uploadSnapshot.ref.getDownloadURL();
        }

        // Save post document to Firestore with the short URL
        await firestore.collection('posts').add({
            user: username,
            videoUrl: finalVideoUrl,
            caption: 'Check out this video clip!',
            likes: [],
            reactions: {},
            timestamp: window.firebase.firestore.FieldValue.serverTimestamp()
        });

        // Reset inputs and close modal
        if (modal) modal.style.display = 'none';
        document.getElementById('videoUrlInput').value = '';
        document.getElementById('videoFileInput').value = '';
        window.pendingVideoFile = null;
        window.pendingVideoUrl = '';

        alert('Video published successfully!');
    } catch (error) {
        console.error('Error uploading post:', error);
        alert('Upload failed: ' + error.message);
    }
};

// Check if current user is Steven and display Admin access

window.addEventListener('DOMContentLoaded', () => {
    const adminBtn = document.getElementById('adminBadgeBtn');
    const adminTab = document.getElementById('adminTabBtn');

    if (!isAdminUser()) {
        if (adminBtn) adminBtn.style.display = 'none';
        if (adminTab) adminTab.style.display = 'none';
        return;
    }

    if (adminTab) {
        adminTab.style.display = 'inline-block';
    }

    if (adminBtn) {
        adminBtn.onclick = () => {
            switchTab('admin');
        };
    }
});

// Expose preview function globally on window (merged single implementation)
window.previewVideoUrlUpload = function() {
    const input = document.getElementById('videoUrlInput');
    const url = input ? input.value.trim() : '';

    if (!url) {
        alert('Please paste a valid video URL first!');
        return;
    }

    window.pendingVideoUrl = url;

    if (typeof showPreviewModal === 'function') {
        showPreviewModal(url, false);
    } else {
        window.showPreviewModal(url, false);
    }
};
window.previewVideoUpload = window.previewVideoUrlUpload;

window.showPreviewModal = function(url, isLocalFile) {
    const modal = document.getElementById('uploadPreviewModal');
    const container = document.getElementById('modalVideoPreviewContainer');
    if (!container || !modal) return;

    const rawUrl = typeof url === 'string' ? url.trim() : '';
    const ytId = !isLocalFile ? extractYouTubeId(rawUrl) : '';

    if (ytId) {
        const iframe = document.createElement('iframe');
        iframe.src = `https://www.youtube-nocookie.com/embed/${ytId}`;
        iframe.referrerPolicy = 'strict-origin-when-cross-origin';
        iframe.allowFullscreen = true;
        iframe.style.cssText = 'width: 100%; height: 200px; border: none; border-radius: 8px;';
        container.replaceChildren(iframe);
        modal.style.display = 'flex';
        return;
    }

    let isSafeUrl = false;
    if (isLocalFile && /^data:video\/[a-z0-9.+-]+;base64,/i.test(rawUrl)) {
        isSafeUrl = true;
    } else {
        try {
            const parsed = new URL(rawUrl);
            isSafeUrl = parsed.protocol === 'https:' || parsed.protocol === 'http:';
        } catch {
            isSafeUrl = false;
        }
    }

    if (!isSafeUrl) {
        const notice = document.createElement('p');
        notice.style.cssText = 'color: #f87171; font-size: 13px; text-align: center; padding: 16px;';
        notice.textContent = 'Unsupported or unsafe video URL.';
        container.replaceChildren(notice);
        modal.style.display = 'flex';
        return;
    }

    const video = document.createElement('video');
    video.src = rawUrl;
    video.controls = true;
    video.playsInline = true;
    video.style.cssText = 'width: 100%; max-height: 200px; object-fit: contain; display: block;';
    container.replaceChildren(video);
    modal.style.display = 'flex';
};

// 1. Check local phone video file size before reading base64
window.previewDeviceFile = function(event) {
    const file = event.target.files[0];
    if (!file) return;

    // Check raw file size: max ~700KB to stay safely under Firestore's 1MB limit
    const MAX_BYTES = 700 * 1024; // 700 KB
    
    if (file.size > MAX_BYTES) {
        alert('⚠️ Video file is too large for direct database saving!\n\nPlease select a smaller video clip (under 700KB) or paste a YouTube / Web link above.');
        event.target.value = ''; // Reset input
        return;
    }

    const reader = new FileReader();
    reader.onload = function(e) {
        window.pendingVideoUrl = e.target.result;
        window.pendingVideoFile = file;

        if (typeof window.showPreviewModal === 'function') {
            window.showPreviewModal(e.target.result, true);
        }
    };
    reader.readAsDataURL(file);
};


// Strict Admin Check Function
function checkAdminPermissions() {
    const username = (localStorage.getItem('codm_username') || '').trim();
    const adminTabBtn = document.getElementById('adminNavTab');
    const adminSection = document.getElementById('adminSection');
    const cctvCard = document.getElementById('homeCctvCard');

    // ONLY STEVEN is granted Admin privileges
    if (isAdminUser()) {
        if (adminTabBtn) adminTabBtn.style.display = 'inline-block';
        if (cctvCard) cctvCard.style.display = 'flex';
    } else {
        // Hide Admin tab and local-Wi-Fi CCTV card for all regular users
        if (adminTabBtn) adminTabBtn.style.display = 'none';
        if (cctvCard) cctvCard.style.display = 'none';
        
        // If non-admin user is currently inside the admin panel, kick them back to 'Home'
        if (adminSection && adminSection.style.display !== 'none') {
            switchTab('homeSection');
            alert('Access Denied: The Admin Panel is exclusively for Steven.');
        }
    }
}

// Run check when page loads
window.addEventListener('DOMContentLoaded', checkAdminPermissions);

// ================= ADMIN PANEL (STEVEN only) =================
const cctvSettings = { enabled: true, pingSeconds: 10, streamCheckUrl: '' };
let cctvPingTimer = null;
let cctvIframeSrc = '';
let adminSettingsUnsub = null;

function adminDb() {
    return window.firebase && window.firebase.firestore ? window.firebase.firestore() : null;
}

function adminSettingsRef() {
    const db = adminDb();
    return db ? db.collection('appConfig').doc('adminSettings') : null;
}

function adminDeny() {
    alert('Access Denied: The Admin Panel is exclusively for Steven.');
}

function restartCctvPingTimer() {
    if (cctvPingTimer) clearInterval(cctvPingTimer);
    cctvPingTimer = null;
    if (cctvSettings.enabled) {
        cctvPingTimer = setInterval(checkCctvPing, Math.max(5, Number(cctvSettings.pingSeconds) || 10) * 1000);
    }
}

function applyCctvSettings() {
    const iframe = document.getElementById('cctvIframe');
    const pingText = document.getElementById('pingText');
    const pingDot = document.getElementById('pingDot');
    const offlinePopup = document.getElementById('cctvOfflinePopup');

    if (iframe) {
        if (!cctvIframeSrc) {
            const current = iframe.getAttribute('src');
            if (current && current !== 'about:blank') cctvIframeSrc = current;
        }
        if (cctvSettings.enabled && isAdminUser()) {
            if (cctvIframeSrc && iframe.getAttribute('src') !== cctvIframeSrc) iframe.setAttribute('src', cctvIframeSrc);
            iframe.style.display = '';
        } else {
            iframe.setAttribute('src', 'about:blank');
            iframe.style.display = 'none';
        }
    }

    restartCctvPingTimer();
    if (cctvSettings.enabled) {
        checkCctvPing();
    } else {
        if (pingDot) pingDot.style.background = '#64748b';
        if (pingText) pingText.innerText = 'Stream OFF';
        if (offlinePopup) offlinePopup.style.display = 'none';
    }

    const select = document.getElementById('adminPingSelect');
    if (select) select.value = String(cctvSettings.pingSeconds);
    adminRefreshCctvStatus();
}

function startCctvSettingsListener() {
    applyCctvSettings();
    const ref = adminSettingsRef();
    if (!ref || adminSettingsUnsub) return;
    adminSettingsUnsub = ref.onSnapshot((doc) => {
        const data = doc.exists ? doc.data() : {};
        cctvSettings.enabled = data.cctvEnabled !== false;
        const seconds = Number(data.pingSeconds);
        cctvSettings.pingSeconds = [5, 10, 30, 60].includes(seconds) ? seconds : 10;
        cctvSettings.streamCheckUrl = typeof data.streamCheckUrl === 'string' ? data.streamCheckUrl.trim() : '';
        applyCctvSettings();
    }, (error) => {
        console.error('Could not listen for admin settings:', error);
    });
}

async function adminSaveSettings(patch) {
    if (!isAdminUser()) { adminDeny(); return false; }
    const ref = adminSettingsRef();
    if (!ref) {
        if ('cctvEnabled' in patch) cctvSettings.enabled = patch.cctvEnabled;
        if ('pingSeconds' in patch) cctvSettings.pingSeconds = patch.pingSeconds;
        applyCctvSettings();
        return true;
    }
    try {
        await ref.set({
            ...patch,
            updatedBy: localStorage.getItem('codm_username') || 'STEVEN',
            updatedAt: window.firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
        return true;
    } catch (error) {
        console.error('Could not save admin setting:', error);
        showWelcomeToast('Could not save setting.');
        return false;
    }
}

function adminRefreshCctvStatus() {
    const set = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = value; };
    const total = pingHistory.length;
    const online = pingHistory.filter((p) => p.status === 'ONLINE').length;
    const last = total ? pingHistory[total - 1] : null;

    set('adminCctvState', cctvSettings.enabled ? '🟢 ON (visible to all users)' : '🔴 OFF (hidden for all users)');
    set('adminCctvConn', !cctvSettings.enabled ? 'Paused' : !last ? 'Checking...' : (last.status === 'ONLINE' ? `Online · ${last.latency} ms` : 'Offline'));
    set('adminCctvUptime', total ? `${Math.round((online / total) * 100)}% (last ${total} checks)` : '--');
    set('adminCctvLast', last ? last.time : '--');

    const toggle = document.getElementById('adminCctvToggleBtn');
    if (toggle) {
        toggle.textContent = cctvSettings.enabled ? '⏻ Turn Stream OFF' : '⏻ Turn Stream ON';
        toggle.style.background = cctvSettings.enabled ? '#ef4444' : '#22c55e';
    }
}

async function adminToggleCctv() {
    if (!isAdminUser()) { adminDeny(); return; }
    const next = !cctvSettings.enabled;
    const ok = await adminSaveSettings({ cctvEnabled: next });
    if (ok) showWelcomeToast(next ? 'CCTV stream turned ON.' : 'CCTV stream turned OFF.');
}

async function adminSetPingInterval(value) {
    if (!isAdminUser()) { adminDeny(); return; }
    const seconds = Number(value);
    if (![5, 10, 30, 60].includes(seconds)) return;
    const ok = await adminSaveSettings({ pingSeconds: seconds });
    if (ok) showWelcomeToast(`Connection check every ${seconds}s.`);
}

function adminCctvCheckNow() {
    if (!isAdminUser()) { adminDeny(); return; }
    if (!cctvSettings.enabled) { showWelcomeToast('Stream is OFF. Turn it ON to check.'); return; }
    checkCctvPing();
}

function adminShowPanel(name) {
    if (!isAdminUser()) { adminDeny(); return; }
    ['cctv', 'posts', 'system'].forEach((key) => {
        const cap = key.charAt(0).toUpperCase() + key.slice(1);
        const panel = document.getElementById('adminPanel' + cap);
        const tab = document.getElementById('adminTab' + cap);
        if (panel) panel.style.display = key === name ? 'block' : 'none';
        if (tab) tab.style.background = key === name ? '#ff4655' : '#334155';
    });
    if (name === 'cctv') adminRefreshCctvStatus();
    if (name === 'posts') adminLoadPosts();
    if (name === 'system') adminRefreshSystemStatus();
}

function adminMakeBtn(label, background, handler) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.style.cssText = `flex:1; width:auto; margin:0; padding:8px; border:none; border-radius:6px; color:#fff; font-weight:bold; font-size:12px; cursor:pointer; background:${background};`;
    button.addEventListener('click', handler);
    return button;
}

async function adminLoadPosts() {
    if (!isAdminUser()) { adminDeny(); return; }
    const list = document.getElementById('adminPostsList');
    const countLabel = document.getElementById('adminPostsCount');
    if (!list) return;
    const db = adminDb();
    if (!db) { list.textContent = 'Firestore is unavailable.'; return; }

    list.textContent = 'Loading...';
    const filter = (document.getElementById('adminPostFilter') || {}).value || 'all';

    try {
        const [postsSnap, videosSnap] = await Promise.all([
            db.collection('posts').get(),
            db.collection('globalVideos').get()
        ]);

        let items = [];
        postsSnap.forEach((d) => {
            const x = d.data();
            items.push({ col: 'posts', id: d.id, user: x.user, caption: x.caption, url: x.videoUrl, time: x.timestamp, reported: x.reported === true || (x.reportCount || 0) > 0, reportCount: x.reportCount || 0, review: x.reviewStatus === 'termination_review', appeal: x.appealSubmitted === true ? (x.appealMessage || '(no message)') : '', reports: Array.isArray(x.reports) ? x.reports : [] });
        });
        videosSnap.forEach((d) => {
            const x = d.data();
            items.push({ col: 'globalVideos', id: d.id, user: x.uploader, caption: x.title, url: x.videoUrl, time: x.createdAt, reported: x.reported === true || (x.reportCount || 0) > 0, reportCount: x.reportCount || 0, review: x.reviewStatus === 'termination_review', appeal: x.appealSubmitted === true ? (x.appealMessage || '(no message)') : '', reports: Array.isArray(x.reports) ? x.reports : [] });
        });

        if (filter === 'reported') items = items.filter((i) => i.reported);
        if (filter === 'review') items = items.filter((i) => i.review);
        const ms = (t) => (t && typeof t.toMillis === 'function' ? t.toMillis() : 0);
        items.sort((a, b) => ms(b.time) - ms(a.time));

        if (countLabel) countLabel.textContent = `${items.length} item(s)`;
        list.replaceChildren();
        if (!items.length) {
            const empty = document.createElement('p');
            empty.textContent = 'Nothing to show.';
            empty.style.cssText = 'color:#94a3b8; font-size:13px;';
            list.appendChild(empty);
            return;
        }

        items.forEach((item) => {
            const card = document.createElement('div');
            card.style.cssText = `background:#0f172a; border:1px solid ${item.review ? '#ef4444' : item.reported ? '#eab308' : '#334155'}; border-radius:10px; padding:12px; margin-bottom:10px;`;

            const head = document.createElement('div');
            head.style.cssText = 'display:flex; justify-content:space-between; gap:8px; margin-bottom:6px; font-size:13px;';
            const who = document.createElement('b');
            who.textContent = item.user || 'Unknown';
            who.style.color = '#f8fafc';
            const tag = document.createElement('span');
            tag.textContent = item.col === 'posts' ? 'Post' : 'Global video';
            tag.style.cssText = 'color:#64748b; font-size:11px;';
            head.append(who, tag);

            const caption = document.createElement('p');
            caption.textContent = item.caption || '(no title)';
            caption.style.cssText = 'margin:0 0 6px; color:#cbd5e1; font-size:13px; word-break:break-word;';

            const meta = document.createElement('div');
            meta.style.cssText = 'font-size:11px; color:#94a3b8; margin-bottom:8px;';
            const when = item.time && typeof item.time.toDate === 'function' ? item.time.toDate().toLocaleString() : '';
            const badges = [when, item.reported ? `🚩 Reported${item.reportCount ? ' x' + item.reportCount : ''}` : '', item.review ? '⛔ Under termination review' : ''].filter(Boolean);
            meta.textContent = badges.join('  ·  ');

            card.append(head, caption, meta);

            if (item.reports && item.reports.length) {
                const reportBox = document.createElement('div');
                reportBox.style.cssText = 'margin:0 0 8px; padding:8px; background:#1e293b; border-left:3px solid #eab308; border-radius:4px; font-size:12px; color:#e2e8f0;';
                item.reports.forEach((r) => {
                    const line = document.createElement('p');
                    line.textContent = `🚩 ${r.reason || 'Report'}${r.details ? ' — ' + r.details : ''} (by ${r.by || 'unknown'})`;
                    line.style.cssText = 'margin:0 0 4px; word-break:break-word;';
                    reportBox.appendChild(line);
                });
                card.appendChild(reportBox);
            }

            if (item.appeal) {
                const appeal = document.createElement('p');
                appeal.textContent = '📨 Owner appeal: ' + item.appeal;
                appeal.style.cssText = 'margin:0 0 8px; padding:8px; background:#1e293b; border-left:3px solid #38bdf8; border-radius:4px; color:#e2e8f0; font-size:12px; word-break:break-word;';
                card.appendChild(appeal);
            }

            if (/^https?:\/\//i.test(item.url || '')) {
                const link = document.createElement('a');
                link.href = item.url;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.textContent = '▶ Open video';
                link.style.cssText = 'color:#38bdf8; font-size:12px; display:inline-block; margin-bottom:8px;';
                card.appendChild(link);
            }

            const actions = document.createElement('div');
            actions.style.cssText = 'display:flex; gap:6px;';
            if (item.review || item.reported) {
                actions.appendChild(adminMakeBtn('✅ Clear flags', '#22c55e', () => adminClearFlags(item.col, item.id)));
            }
            if (!item.review) {
                actions.appendChild(adminMakeBtn('⛔ Submit for review', '#f59e0b', () => adminFlagForReview(item.col, item.id)));
            }
            actions.appendChild(adminMakeBtn('🗑 Delete', '#ef4444', () => adminDeletePost(item.col, item.id)));
            card.appendChild(actions);
            list.appendChild(card);
        });
    } catch (error) {
        console.error('Could not load posts for admin:', error);
        list.textContent = 'Could not load posts: ' + (error.code || error.message);
    }
}

async function adminFlagForReview(col, id) {
    if (!isAdminUser()) { adminDeny(); return; }
    if (!confirm('Submit this video for termination review? It will be hidden from the feeds until you clear the flag or delete it.')) return;
    try {
        await adminDb().collection(col).doc(id).update({
            reviewStatus: 'termination_review',
            reviewedBy: localStorage.getItem('codm_username') || 'STEVEN',
            reviewedAt: window.firebase.firestore.FieldValue.serverTimestamp()
        });
        showWelcomeToast('Submitted for termination review.');
        adminLoadPosts();
    } catch (error) {
        console.error('Could not flag video:', error);
        alert('Could not flag video: ' + (error.code || error.message));
    }
}

async function adminClearFlags(col, id) {
    if (!isAdminUser()) { adminDeny(); return; }
    const FieldValue = window.firebase.firestore.FieldValue;
    try {
        await adminDb().collection(col).doc(id).update({
            reviewStatus: FieldValue.delete(),
            reviewedBy: FieldValue.delete(),
            reviewedAt: FieldValue.delete(),
            reported: false,
            reportCount: 0,
            appealSubmitted: FieldValue.delete(),
            appealMessage: FieldValue.delete(),
            appealAt: FieldValue.delete(),
            reports: FieldValue.delete()
        });
        showWelcomeToast('Flags cleared.');
        adminLoadPosts();
    } catch (error) {
        console.error('Could not clear flags:', error);
        alert('Could not clear flags: ' + (error.code || error.message));
    }
}

async function adminDeletePost(col, id) {
    if (!isAdminUser()) { adminDeny(); return; }
    if (!confirm('Delete this video permanently? This cannot be undone.')) return;
    try {
        await adminDb().collection(col).doc(id).delete();
        showWelcomeToast('Deleted.');
        adminLoadPosts();
    } catch (error) {
        console.error('Could not delete post:', error);
        alert('Could not delete: ' + (error.code || error.message));
    }
}

async function adminRefreshSystemStatus() {
    if (!isAdminUser()) { adminDeny(); return; }
    const box = document.getElementById('adminSystemStatus');
    if (!box) return;

    const rows = [
        ['App version', SITE_VERSION],
        ['Signed in as', localStorage.getItem('codm_username') || '--'],
        ['Device network', (window.__codmNetState && window.__codmNetState !== 'checking') ? window.__codmNetState : (navigator.onLine ? 'online' : 'offline')],
        ['CCTV stream', cctvSettings.enabled ? 'ON' : 'OFF'],
        ['Firestore', 'Checking...']
    ];
    const draw = () => {
        box.replaceChildren(...rows.map(([label, value]) => {
            const row = document.createElement('div');
            row.style.cssText = 'display:flex; justify-content:space-between; gap:10px; font-size:13px; padding:4px 0; color:#cbd5e1;';
            const l = document.createElement('span'); l.textContent = label;
            const v = document.createElement('b'); v.textContent = value;
            row.append(l, v);
            return row;
        }));
    };
    draw();

    const db = adminDb();
    if (!db) rows[4][1] = 'Unavailable';
    else {
        try { await db.collection('appConfig').doc('adminSettings').get(); rows[4][1] = 'Connected'; }
        catch (error) { rows[4][1] = 'Error: ' + (error.code || error.message); }
    }
    draw();
}

// ================= REPORT A VIDEO (reason picker -> sent to STEVEN) =================
const REPORT_REASONS = [
    'Sexual content',
    'Violent or repulsive content',
    'Hateful or abusive content',
    'Harassment or bullying',
    'Harmful or dangerous acts',
    'Suicide, self-harm, or eating disorders',
    'Child abuse or child safety',
    'Spam or misleading'
];
const REPORT_SAFETY_REASONS = ['Suicide, self-harm, or eating disorders', 'Child abuse or child safety'];
let reportTarget = null;

function buildReportReasonList() {
    const list = document.getElementById('reportReasonList');
    if (!list || list.childElementCount) return;
    REPORT_REASONS.forEach((reason, index) => {
        const label = document.createElement('label');
        label.style.cssText = 'display:flex; align-items:center; gap:12px; padding:9px 4px; color:#f1f5f9; font-size:14px; cursor:pointer;';
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'reportReason';
        radio.value = reason;
        radio.id = 'reportReason' + index;
        radio.style.cssText = 'width:18px; height:18px; margin:0; flex-shrink:0; accent-color:#ff4655;';
        radio.addEventListener('change', () => {
            const next = document.getElementById('reportNextBtn');
            if (next) { next.disabled = false; next.style.opacity = '1'; }
        });
        const text = document.createElement('span');
        text.textContent = reason;
        label.append(radio, text);
        list.appendChild(label);
    });
}

function openReportModal(col, id, owner, title) {
    const modal = document.getElementById('reportModal');
    if (!modal) return;
    buildReportReasonList();
    reportTarget = { col, id, owner, title };

    document.querySelectorAll('input[name="reportReason"]').forEach((r) => { r.checked = false; });
    const details = document.getElementById('reportDetails');
    if (details) details.value = '';
    const next = document.getElementById('reportNextBtn');
    if (next) { next.disabled = true; next.style.opacity = '0.5'; next.textContent = 'Next'; }
    const name = document.getElementById('reportVideoName');
    if (name) name.textContent = title ? '🎬 ' + title : '';
    const pick = document.getElementById('reportStepPick');
    const done = document.getElementById('reportStepDone');
    if (pick) pick.style.display = 'block';
    if (done) done.style.display = 'none';
    modal.style.display = 'flex';
}

function closeReportModal() {
    const modal = document.getElementById('reportModal');
    if (modal) modal.style.display = 'none';
    reportTarget = null;
}

async function submitReport() {
    const target = reportTarget;
    const db = adminDb();
    const chosen = document.querySelector('input[name="reportReason"]:checked');
    if (!target || !db || !chosen) return;

    const reason = chosen.value;
    const detailsEl = document.getElementById('reportDetails');
    const details = detailsEl ? detailsEl.value.trim().slice(0, 300) : '';
    const by = (localStorage.getItem('codm_username') || 'Anonymous').trim();
    const next = document.getElementById('reportNextBtn');
    if (next) { next.disabled = true; next.textContent = 'Sending...'; }

    try {
        const FieldValue = window.firebase.firestore.FieldValue;
        await db.collection(target.col).doc(target.id).update({
            reported: true,
            reportCount: FieldValue.increment(1),
            reports: FieldValue.arrayUnion({ reason, details, by, at: Date.now() })
        });

        let done = [];
        try { done = JSON.parse(localStorage.getItem('codm_reported_posts') || '[]'); } catch (error) { done = []; }
        done.push(target.col + ':' + target.id);
        localStorage.setItem('codm_reported_posts', JSON.stringify(done));

        const note = document.getElementById('reportSafetyNote');
        if (note) note.style.display = REPORT_SAFETY_REASONS.includes(reason) ? 'block' : 'none';
        document.getElementById('reportStepPick').style.display = 'none';
        document.getElementById('reportStepDone').style.display = 'block';
    } catch (error) {
        console.error('Could not submit report:', error);
        showWelcomeToast('Could not send report. Try again.');
        if (next) { next.disabled = false; next.textContent = 'Next'; }
    }
}

// Any user can report a video; owners can't report their own
window.reportPost = function(postId, owner, col, title) {
    const collection = col || 'posts';
    const me = (localStorage.getItem('codm_username') || '').trim().toLowerCase();
    if (me && String(owner || '').trim().toLowerCase() === me) {
        showWelcomeToast("You can't report your own video.");
        return;
    }
    let done = [];
    try { done = JSON.parse(localStorage.getItem('codm_reported_posts') || '[]'); } catch (error) { done = []; }
    if (done.includes(collection + ':' + postId) || done.includes(postId)) {
        showWelcomeToast('You already reported this video.');
        return;
    }
    openReportModal(collection, postId, owner, title);
};

window.submitReport = submitReport;
window.closeReportModal = closeReportModal;

window.adminShowPanel = adminShowPanel;
window.adminToggleCctv = adminToggleCctv;
window.adminCctvCheckNow = adminCctvCheckNow;
window.adminSetPingInterval = adminSetPingInterval;
window.adminLoadPosts = adminLoadPosts;
window.adminRefreshSystemStatus = adminRefreshSystemStatus;

// ================= VIDEO REVIEW NOTICE (for the video's owner) =================
let reviewNoticeQueue = [];
let reviewNoticeCurrent = null;
let reviewNoticeCheckedFor = '';

async function checkMyVideoReviewNotices(username) {
    const name = (username || localStorage.getItem('codm_username') || '').trim();
    const db = adminDb();
    if (!name || !db || reviewNoticeCheckedFor === name) return;
    if (isAdminUser()) return; // the admin is the reviewer, not the one being reviewed
    reviewNoticeCheckedFor = name;

    try {
        const [postsSnap, videosSnap] = await Promise.all([
            db.collection('posts').where('user', '==', name).get(),
            db.collection('globalVideos').where('uploader', '==', name).get()
        ]);

        const found = [];
        const collect = (col, doc) => {
            const x = doc.data();
            const underReview = x.reviewStatus === 'termination_review';
            const reported = x.reported === true || (x.reportCount || 0) > 0;
            if (!underReview && !reported) return;
            const state = underReview ? 'review' : 'reported:' + (x.reportCount || 1);
            const seenKey = `codm_review_seen_${col}_${doc.id}_${state}`;
            if (localStorage.getItem(seenKey)) return;
            found.push({ col, id: doc.id, seenKey, title: x.caption || x.title || 'Your video', appealSubmitted: x.appealSubmitted === true });
        };
        postsSnap.forEach((d) => collect('posts', d));
        videosSnap.forEach((d) => collect('globalVideos', d));

        reviewNoticeQueue = found;
        showNextReviewNotice();
    } catch (error) {
        console.error('Could not check video review notices:', error);
    }
}

function showNextReviewNotice() {
    const modal = document.getElementById('reviewNoticeModal');
    reviewNoticeCurrent = reviewNoticeQueue.shift() || null;
    if (!modal) return;
    if (!reviewNoticeCurrent) { modal.style.display = 'none'; return; }

    const item = reviewNoticeCurrent;
    const text = document.getElementById('reviewNoticeText');
    const video = document.getElementById('reviewNoticeVideo');
    const message = document.getElementById('reviewNoticeMessage');
    const submitBtn = document.getElementById('reviewNoticeSubmitBtn');

    if (text) text.textContent = item.appealSubmitted
        ? 'Your report was sent to Steven. Please wait while the video is reviewed.'
        : 'This video was reported and is being reviewed. You can send a report to explain your side, or wait until the review is finished.';
    if (video) video.textContent = '🎬 ' + item.title;
    if (message) { message.value = ''; message.style.display = item.appealSubmitted ? 'none' : 'block'; }
    if (submitBtn) submitBtn.style.display = item.appealSubmitted ? 'none' : 'block';
    modal.style.display = 'flex';
}

function waitForReviewResult() {
    if (reviewNoticeCurrent) localStorage.setItem(reviewNoticeCurrent.seenKey, '1');
    showNextReviewNotice();
}

async function submitReviewReport() {
    const item = reviewNoticeCurrent;
    const db = adminDb();
    if (!item || !db) return;
    const messageEl = document.getElementById('reviewNoticeMessage');
    const message = messageEl ? messageEl.value.trim().slice(0, 500) : '';
    const submitBtn = document.getElementById('reviewNoticeSubmitBtn');
    if (submitBtn) submitBtn.disabled = true;

    try {
        await db.collection(item.col).doc(item.id).update({
            appealSubmitted: true,
            appealMessage: message,
            appealAt: window.firebase.firestore.FieldValue.serverTimestamp()
        });
        localStorage.setItem(item.seenKey, '1');
        showWelcomeToast('Report sent to Steven. Please wait for the review.');
        showNextReviewNotice();
    } catch (error) {
        console.error('Could not submit review report:', error);
        showWelcomeToast('Could not send report. Try again.');
    } finally {
        if (submitBtn) submitBtn.disabled = false;
    }
}

window.submitReviewReport = submitReviewReport;
window.waitForReviewResult = waitForReviewResult;

// ================= LIKES, COMMENTS & SHARE (Home feed posts) =================
const SHARE_BASE_URL = 'https://share.codm.meme/';
const openCommentPanels = new Set();
const commentUnsubs = new Map();
let shareCurrentLink = '';
let shareCurrentTitle = '';

function escapeFeedHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function currentFeedUser() {
    return (localStorage.getItem('codm_username') || '').trim();
}

function renderLikeButton(button, likes) {
    if (!button) return;
    const list = Array.isArray(likes) ? likes : [];
    const me = currentFeedUser();
    const liked = !!me && list.includes(me);
    button.textContent = `${liked ? '❤️' : '🤍'} ${list.length}`;
    button.style.background = liked ? '#3b1220' : '#0f172a';
    button.style.borderColor = liked ? '#ff4655' : '#334155';
}

function renderCommentButton(button, count) {
    if (!button) return;
    const n = Number(count) || 0;
    button.textContent = n > 0 ? `💬 ${n}` : '💬 Comments';
}

// Like/comment changes only update the numbers, so videos keep playing and open comment boxes stay open
function updateFeedCardsInPlace(container, postsList) {
    postsList.forEach((post) => {
        const card = container.querySelector(`.post-card[data-post-id="${CSS.escape(post.id)}"]`);
        if (!card) return;
        renderLikeButton(card.querySelector('.like-btn-action'), post.likes);
        renderCommentButton(card.querySelector('.comment-btn-action'), post.commentCount);
    });
}

window.toggleLike = async function(postId) {
    const username = currentFeedUser();
    if (!username) { alert('Please log in to like videos.'); return; }
    const db = adminDb();
    if (!db) return;
    const ref = db.collection('posts').doc(postId);
    const FieldValue = window.firebase.firestore.FieldValue;
    try {
        await db.runTransaction(async (tx) => {
            const snap = await tx.get(ref);
            if (!snap.exists) return;
            const likes = Array.isArray(snap.data().likes) ? snap.data().likes : [];
            tx.update(ref, { likes: likes.includes(username) ? FieldValue.arrayRemove(username) : FieldValue.arrayUnion(username) });
        });
    } catch (error) {
        console.error('Could not update like:', error);
        showWelcomeToast('Could not update like.');
    }
};

function closeAllCommentListeners() {
    commentUnsubs.forEach((unsubscribe) => { try { unsubscribe(); } catch (error) { /* already closed */ } });
    commentUnsubs.clear();
}

function formatCommentTime(timestamp) {
    if (!timestamp || typeof timestamp.toDate !== 'function') return 'just now';
    const seconds = Math.max(0, Math.round((Date.now() - timestamp.toDate().getTime()) / 1000));
    if (seconds < 60) return 'just now';
    if (seconds < 3600) return Math.floor(seconds / 60) + 'm ago';
    if (seconds < 86400) return Math.floor(seconds / 3600) + 'h ago';
    return timestamp.toDate().toLocaleDateString();
}

function openCommentsPanel(card, postId) {
    const db = adminDb();
    if (!card || !db) return;
    let panel = card.querySelector('.comments-panel');
    if (!panel) {
        panel = document.createElement('div');
        panel.className = 'comments-panel';
        panel.style.cssText = 'margin-top:12px; border-top:1px solid #334155; padding-top:10px;';

        const list = document.createElement('div');
        list.className = 'comments-list';
        list.style.cssText = 'max-height:220px; overflow-y:auto; margin-bottom:10px; display:flex; flex-direction:column; gap:8px;';

        const row = document.createElement('div');
        row.style.cssText = 'display:flex; gap:6px;';
        const input = document.createElement('input');
        input.type = 'text';
        input.maxLength = 300;
        input.placeholder = 'Add a comment on this video...';
        input.autocomplete = 'off';
        input.style.cssText = 'flex:1; min-width:0; width:auto; margin:0; padding:9px; background:#0f172a; border:1px solid #334155; color:#fff; border-radius:8px; font-size:13px;';
        const postBtn = document.createElement('button');
        postBtn.type = 'button';
        postBtn.textContent = 'Post';
        postBtn.style.cssText = 'width:auto; margin:0; padding:9px 14px; background:#ff4655; color:#fff; border:none; border-radius:8px; font-weight:bold; font-size:13px; cursor:pointer;';

        const submit = async () => {
            const text = input.value.trim().slice(0, 300);
            const username = currentFeedUser();
            if (!username) { alert('Please log in to comment.'); return; }
            if (!text) return;
            postBtn.disabled = true;
            try {
                const FieldValue = window.firebase.firestore.FieldValue;
                const postRef = db.collection('posts').doc(postId);
                const commentRef = postRef.collection('comments').doc();
                const batch = db.batch();
                batch.set(commentRef, { user: username, text, createdAt: FieldValue.serverTimestamp() });
                batch.update(postRef, { commentCount: FieldValue.increment(1) });
                await batch.commit();
                input.value = '';
            } catch (error) {
                console.error('Could not post comment:', error);
                showWelcomeToast('Could not post comment.');
            } finally {
                postBtn.disabled = false;
            }
        };
        postBtn.addEventListener('click', submit);
        input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); submit(); } });

        row.append(input, postBtn);
        panel.append(list, row);
        card.appendChild(panel);
    }
    panel.style.display = 'block';
    openCommentPanels.add(postId);

    if (commentUnsubs.has(postId)) return;
    const list = panel.querySelector('.comments-list');
    const unsubscribe = db.collection('posts').doc(postId).collection('comments')
        .orderBy('createdAt', 'asc').limit(100)
        .onSnapshot((snapshot) => {
            list.replaceChildren();
            if (snapshot.empty) {
                const empty = document.createElement('p');
                empty.textContent = 'No comments yet. Be the first!';
                empty.style.cssText = 'margin:0; color:#64748b; font-size:12px;';
                list.appendChild(empty);
                return;
            }
            const me = currentFeedUser();
            snapshot.forEach((doc) => {
                const c = doc.data();
                const item = document.createElement('div');
                item.style.cssText = 'background:#0f172a; border-radius:8px; padding:8px 10px;';
                const head = document.createElement('div');
                head.style.cssText = 'display:flex; justify-content:space-between; gap:8px; font-size:11px; margin-bottom:3px;';
                const who = document.createElement('b');
                who.textContent = c.user || 'Unknown';
                who.style.color = '#f8fafc';
                const meta = document.createElement('span');
                meta.textContent = formatCommentTime(c.createdAt);
                meta.style.color = '#64748b';
                head.append(who, meta);
                const body = document.createElement('div');
                body.textContent = c.text || '';
                body.style.cssText = 'color:#cbd5e1; font-size:13px; word-break:break-word;';
                item.append(head, body);

                if (me && (me === c.user || isAdminUser())) {
                    const del = document.createElement('button');
                    del.type = 'button';
                    del.textContent = 'Delete';
                    del.style.cssText = 'width:auto; margin:4px 0 0; padding:0; background:none; border:none; color:#f87171; font-size:11px; cursor:pointer;';
                    del.addEventListener('click', async () => {
                        if (!confirm('Delete this comment?')) return;
                        try {
                            const FieldValue = window.firebase.firestore.FieldValue;
                            const postRef = db.collection('posts').doc(postId);
                            const batch = db.batch();
                            batch.delete(postRef.collection('comments').doc(doc.id));
                            batch.update(postRef, { commentCount: FieldValue.increment(-1) });
                            await batch.commit();
                        } catch (error) {
                            console.error('Could not delete comment:', error);
                            showWelcomeToast('Could not delete comment.');
                        }
                    });
                    item.appendChild(del);
                }
                list.appendChild(item);
            });
            list.scrollTop = list.scrollHeight;
        }, (error) => {
            console.error('Could not load comments:', error);
            list.textContent = 'Could not load comments.';
        });
    commentUnsubs.set(postId, unsubscribe);
}

window.toggleComments = function(postId) {
    const card = document.querySelector(`.post-card[data-post-id="${CSS.escape(postId)}"]`);
    if (!card) return;
    const panel = card.querySelector('.comments-panel');
    if (panel && panel.style.display !== 'none') {
        panel.style.display = 'none';
        openCommentPanels.delete(postId);
        const unsubscribe = commentUnsubs.get(postId);
        if (unsubscribe) { unsubscribe(); commentUnsubs.delete(postId); }
        return;
    }
    openCommentsPanel(card, postId);
};

function randomShareCode(length = 8) {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

// Each video gets one random short link, saved so it stays the same every time
window.sharePost = async function(postId, post) {
    const db = adminDb();
    const title = (post && (post.caption || post.title)) || 'Video';
    let code = post && post.shareCode;

    if (!code && db) {
        try {
            for (let attempt = 0; attempt < 3 && !code; attempt++) {
                const candidate = randomShareCode(8);
                const existing = await db.collection('shareLinks').doc(candidate).get();
                if (!existing.exists) code = candidate;
            }
            if (code) {
                const FieldValue = window.firebase.firestore.FieldValue;
                await db.collection('shareLinks').doc(code).set({
                    col: 'posts', postId, title, videoUrl: (post && post.videoUrl) || '',
                    createdBy: currentFeedUser(), createdAt: FieldValue.serverTimestamp()
                });
                await db.collection('posts').doc(postId).update({ shareCode: code });
                if (post) post.shareCode = code;
            }
        } catch (error) {
            console.error('Could not save share link:', error);
        }
    }
    if (!code) code = randomShareCode(8);

    shareCurrentLink = SHARE_BASE_URL + code;
    shareCurrentTitle = title;
    const modal = document.getElementById('shareModal');
    const input = document.getElementById('shareLinkInput');
    const name = document.getElementById('shareVideoName');
    const copyBtn = document.getElementById('shareCopyBtn');
    const nativeBtn = document.getElementById('shareNativeBtn');
    if (!modal || !input) return;
    input.value = shareCurrentLink;
    if (name) name.textContent = '🎬 ' + title;
    if (copyBtn) copyBtn.textContent = 'Copy';
    if (nativeBtn) nativeBtn.style.display = navigator.share ? 'block' : 'none';
    modal.style.display = 'flex';
};

async function copyShareLink() {
    const input = document.getElementById('shareLinkInput');
    const copyBtn = document.getElementById('shareCopyBtn');
    if (!input) return;
    try {
        await navigator.clipboard.writeText(input.value);
    } catch (error) {
        input.select();
        document.execCommand('copy');
    }
    if (copyBtn) {
        copyBtn.textContent = 'Copied!';
        setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1500);
    }
}

function nativeShareLink() {
    if (navigator.share) navigator.share({ title: shareCurrentTitle, url: shareCurrentLink }).catch(() => {});
}

function closeShareModal() {
    const modal = document.getElementById('shareModal');
    if (modal) modal.style.display = 'none';
}

window.copyShareLink = copyShareLink;
window.nativeShareLink = nativeShareLink;
window.closeShareModal = closeShareModal;

// ================= SUPPORT ASSISTANT (Contact tab) =================
// Paste the URL of your secure AI proxy here (see support-ai-worker.js) to turn on AI answers.
// Never put an API key in this file: anyone can read it. Leave empty to use the built-in help only.
const SUPPORT_AI_URL = 'https://codm-support.duolingoversion6-16-1.workers.dev/';

const SUPPORT_GREETING = "Hi! I'm CodmCinema's automated support assistant. Ask me about reporting videos, uploads, the CCTV, your account and more.";
const SUPPORT_FALLBACK = "I'm not sure about that one. Try asking another way, or add your email in the form below and tap \"Send this chat to Steven\".";

const SUPPORT_FAQ = [
    { keys: ['report', 'flag a', 'abuse', 'bullying', 'harass', 'ulat'], answer: "Tap 🚩 Report under a video, pick what's going on (for example harassment or bullying), then press Next. Your report goes straight to Steven. You can't report your own videos." },
    { keys: ['review', 'reviewed', 'hidden', 'removed', 'taken down', 'appeal', 'termination', 'my video was'], answer: "If one of your videos is reported, it may be hidden while Steven reviews it. When you open the app you'll see a popup where you can send a report to explain your side, or wait. After the review the video is restored or deleted." },
    { keys: ['upload', 'post a video', 'add a video', 'video link', 'paste link', 'share a video'], answer: "On the Home tab, paste a video link or choose a video from your device, check the preview, then confirm to post it." },
    { keys: ['likes', 'heart', 'comments', 'add a comment', 'share link', 'shareable'], answer: "Tap ❤️ to like a video, 💬 to open the comments and add one, and ↗️ Share to get a link you can copy." },
    { keys: ['cctv', 'camera', 'stream', 'black screen', 'live feed'], answer: "The CCTV card shows a live camera and only works when your phone is on the same Wi-Fi as the camera. Steven can also switch it off. If it looks black or offline, reload the app and check your Wi-Fi. If it keeps happening, send this chat to Steven." },
    { keys: ['login', 'log in', 'sign up', 'signup', 'sign in', "can't log", 'cant log', 'verification'], answer: "Type a username on the welcome screen and tap Log In / Sign Up. If nothing happens, close and reopen the app, make sure you're online, and try again." },
    { keys: ['username', 'change name', 'rename', 'profile photo', 'profile picture', 'avatar'], answer: "Open the Profile tab to change your username or profile photo." },
    { keys: ['delete account', 'delete my account', 'delete my data', 'delete data', 'account data', 'remove my data', 'burahin', 'privacy'], answer: "Go to Settings and tap Delete Account Data, then confirm. Only do this if you're sure." },
    { keys: ['language', 'wika', 'dark mode', 'ringtone', 'ram', 'status'], answer: "In Settings you can change the language, set your status, pick the incoming call ringtone, and turn dark mode or the RAM optimizer on or off." },
    { keys: ['friend', 'chat', 'video call', 'messages', 'microphone', 'mic '], answer: "Open the Messages tab, choose a friend to chat with, and tap Video Call to call them. If the call doesn't start, allow camera and microphone permission for the app in your phone settings." },
    { keys: ['update', 'apk', 'new version', 'install'], answer: "When a new version is out, a banner at the top of the app has a button to download the APK. Install it over the old app." },
    { keys: ['notification', 'notifications', 'push', 'alert'], answer: "Make sure notifications are allowed for CodmCinema in your phone settings, including the CODM Cinema Alerts channel." },
    { keys: ['rules', 'guidelines', 'allowed', 'banned', 'blocked', 'policy', 'terms'], answer: "Open the Guidelines tab for the full community rules. Content that breaks them can be removed, and serious or repeated violations can get access blocked." },
    { keys: ['steven', 'developer', 'human', 'real person', 'contact', 'owner'], answer: "You can message Steven with the form below. Add your email so he can reply, and use \"Send this chat to Steven\" to include this conversation." },
    { keys: ['hi', 'hello', 'hey', 'kumusta', 'hola'], answer: "Hi! What can I help you with?" }
];

let supportHistory = [];
let supportBusy = false;

function supportFaqAnswer(text) {
    const lower = ' ' + String(text).toLowerCase() + ' ';
    const tokens = lower.split(/[^a-z0-9']+/).filter(Boolean);
    let best = null;
    let bestScore = 0;
    SUPPORT_FAQ.forEach((entry) => {
        let score = 0;
        entry.keys.forEach((key) => {
            const hit = key.length <= 3 ? tokens.includes(key.trim()) : lower.includes(key);
            if (hit) score += key.includes(' ') ? 2 : 1;
        });
        if (score > bestScore) { bestScore = score; best = entry; }
    });
    return best ? best.answer : SUPPORT_FALLBACK;
}

function addSupportBubble(role, text) {
    const box = document.getElementById('supportMessages');
    if (!box) return null;
    const bubble = document.createElement('div');
    bubble.textContent = text;
    bubble.style.cssText = 'max-width:85%; padding:8px 10px; border-radius:10px; font-size:13px; line-height:1.4; white-space:pre-wrap; word-break:break-word; ' +
        (role === 'user' ? 'align-self:flex-end; background:#ff4655; color:#fff;' : 'align-self:flex-start; background:#1e293b; color:#e2e8f0;');
    box.appendChild(bubble);
    box.scrollTop = box.scrollHeight;
    return bubble;
}

async function askSupportAi() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
        const messages = supportHistory.slice(-8);
        while (messages.length && messages[0].role !== 'user') messages.shift();
        const response = await fetch(SUPPORT_AI_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ messages }),
            signal: controller.signal
        });
        if (!response.ok) return null;
        const data = await response.json();
        return typeof data.reply === 'string' && data.reply.trim() ? data.reply.trim().slice(0, 1200) : null;
    } catch (error) {
        console.warn('Support AI unavailable, using built-in help:', error);
        return null;
    } finally {
        clearTimeout(timer);
    }
}

window.sendSupportMessage = async function(preset) {
    if (supportBusy) return;
    const input = document.getElementById('supportInput');
    const text = (typeof preset === 'string' ? preset : (input ? input.value : '')).trim().slice(0, 300);
    if (!text) return;
    if (input) input.value = '';

    addSupportBubble('user', text);
    supportHistory.push({ role: 'user', content: text });
    supportBusy = true;
    const sendBtn = document.getElementById('supportSendBtn');
    if (sendBtn) sendBtn.disabled = true;
    const typing = addSupportBubble('assistant', '…');

    let reply = null;
    if (SUPPORT_AI_URL) reply = await askSupportAi();
    if (!reply) reply = supportFaqAnswer(text);

    if (typing) typing.textContent = reply;
    supportHistory.push({ role: 'assistant', content: reply });
    if (supportHistory.length > 20) supportHistory = supportHistory.slice(-20);
    const box = document.getElementById('supportMessages');
    if (box) box.scrollTop = box.scrollHeight;
    supportBusy = false;
    if (sendBtn) sendBtn.disabled = false;
};

// Sends the conversation to Steven using the same inbox as the Contact form
window.escalateSupportChat = async function() {
    if (!supportHistory.length) { showWelcomeToast('Ask a question first.'); return; }
    const emailInput = document.getElementById('contactEmail');
    const nameInput = document.getElementById('contactName');
    const email = emailInput ? emailInput.value.trim() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        showWelcomeToast('Enter your email in the form below so Steven can reply.');
        if (emailInput) emailInput.focus();
        return;
    }
    if (!window.firebase || !window.firebase.firestore) { showWelcomeToast('Messages are unavailable right now.'); return; }

    const username = (localStorage.getItem('codm_username') || currentUser || 'Guest').trim() || 'Guest';
    const name = (nameInput && nameInput.value.trim()) || username;
    const transcript = supportHistory.slice(-12).map((m) => (m.role === 'user' ? 'User: ' : 'Assistant: ') + m.content).join('\n');
    try {
        await window.firebase.firestore().collection('contactMessages').add({
            name: name.slice(0, 100),
            email: email.slice(0, 200),
            message: ('[Support chat]\n' + transcript).slice(0, 2000),
            username,
            source: 'support-chat',
            createdAt: window.firebase.firestore.FieldValue.serverTimestamp()
        });
        showWelcomeToast('Chat sent to Steven.');
    } catch (error) {
        console.error('Could not send support chat:', error);
        showWelcomeToast('Could not send the chat. Please try again.');
    }
};

window.addEventListener('DOMContentLoaded', () => {
    const box = document.getElementById('supportMessages');
    if (box && !box.childElementCount) addSupportBubble('assistant', SUPPORT_GREETING);
    const input = document.getElementById('supportInput');
    if (input) input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') { event.preventDefault(); window.sendSupportMessage(); }
    });
});

window.checkCctvPing = checkCctvPing;

// "No" button in the upload preview modal (was missing, so it did nothing)
window.confirmUploadNo = function() {
    const modal = document.getElementById('uploadPreviewModal');
    const container = document.getElementById('modalVideoPreviewContainer');
    if (modal) modal.style.display = 'none';
    if (container) container.innerHTML = '';
    const fileInput = document.getElementById('videoFileInput');
    if (fileInput) fileInput.value = '';
    window.pendingVideoUrl = '';
    window.pendingVideoFile = null;
};

window.toggleDarkMode = toggleDarkMode;
window.toggleRamSaver = toggleRamSaver;
window.handleContactSubmit = handleContactSubmit;
window.handleDeleteAccount = handleDeleteAccount;
window.openContactMessages = openContactMessages;
window.openBanAppealForms = () => {
    const url = window.CodmBans && window.CodmBans.formResponsesUrl;
    if (url) window.open(url, '_blank', 'noopener');
    else openContactMessages('ban-appeal-form');
};
window.openBannedUserMessages = () => openContactMessages('ban-contact');
window.openChangelogEditor = openChangelogEditor;
window.openAppVersionEditor = openAppVersionEditor;
window.manualCheckForUpdates = manualCheckForUpdates;
window.closeAppVersionEditor = closeAppVersionEditor;

// =====================================================================
// CODMCINEMA BAN SYSTEM + AUTOMATIC VIDEO SCREENING
// Paste this at the VERY END of script.js (after everything else).
// It wraps your existing functions: initializeAppView, confirmUploadYes,
// and reuses isAdminUser, adminDb, showWelcomeToast, handleLogout.
// =====================================================================
(function () {
    'use strict';

    // ---------- Settings ----------
    const BAN_OPTIONS = [
        { label: '1 day', days: 1 },
        { label: '3 days', days: 3 },
        { label: '7 days', days: 7 },
        { label: '30 days', days: 30 },
        { label: 'Permanent', days: null }
    ];
    const DEFAULT_REASON = 'Repeated community guideline violations';
    const DAY_MS = 24 * 60 * 60 * 1000;

    // Words that send an upload to the admin review queue instead of publishing.
    const REVIEW_TERMS = ['porn', 'xxx', 'nsfw', 'nude', 'gore', 'beheading', 'rape', 'self harm', 'suicide video'];

    // Optional: your own server/Cloud Function that inspects the real video
    // (frames/audio) and answers { verdict: 'pass' | 'review' | 'block' }.
    // Leave '' to use only the built-in basic checks.
    const MODERATION_ENDPOINT = 'https://codm-moderation-server.onrender.com';
    const MODERATION_TIMEOUT_MS = 25000; // Render free tier can take ~20s to wake up
    // true = if the service is down or sends a bad (non-JSON) reply, the upload continues
    // using only the built-in word check. false = hold the upload for admin review.
    const MODERATION_FAIL_OPEN = true;

    // ---------- Small helpers ----------
    function getDb() {
        if (typeof adminDb === 'function') return adminDb();
        return window.firebase && window.firebase.firestore ? window.firebase.firestore() : null;
    }
    function fsNs() { return window.firebase.firestore; }
    function me() { return (localStorage.getItem('codm_username') || '').trim(); }
    function toast(message) {
        if (typeof showWelcomeToast === 'function') showWelcomeToast(message);
        else alert(message);
    }
    function el(tag, css, text) {
        const node = document.createElement(tag);
        if (css) node.style.cssText = css;
        if (text !== undefined) node.textContent = text;
        return node;
    }
    function millis(ts) { return ts && typeof ts.toMillis === 'function' ? ts.toMillis() : 0; }
    function fmt(ms) { return new Date(ms).toLocaleString(); }

    // Returns the ban object only if it is still in effect.
    function activeBan(ban) {
        if (!ban) return null;
        if (ban.permanent === true) return ban;
        return millis(ban.until) > Date.now() ? ban : null;
    }

    async function fetchActiveBan(username) {
        const db = getDb();
        if (!db || !username) return null;
        const snap = await db.collection('users').doc(username).get();
        return snap.exists ? activeBan(snap.data().ban) : null;
    }

    function banText(ban) {
        const until = ban.permanent ? 'This ban is permanent.' : 'Your ban ends: ' + fmt(millis(ban.until));
        return 'Reason: ' + (ban.reason || DEFAULT_REASON) + '\n' + until;
    }

    // ---------- Ban screen (shown to the banned user) ----------
    // Two options for the banned user, both delivered to admin STEVEN's inbox
    // (the same "contactMessages" list the admin already opens):
    //   1. Contact STEVEN  - a short free-text message
    //   2. Fill This Form  - a structured appeal form
    const BTN_CSS = 'padding:11px 18px; border:none; border-radius:8px; font-weight:bold; cursor:pointer; font-size:14px; width:100%;';
    const FIELD_CSS = 'width:100%; box-sizing:border-box; padding:10px; margin:0 0 10px; border-radius:8px; border:1px solid #334155; background:#1e293b; color:#f8fafc; font:inherit; font-size:14px;';

    // PASTE YOUR GOOGLE FORM LINK HERE (the "Send" > link version, e.g. https://forms.gle/xxxx).
    // "Fill This Form" opens it in a new tab. If left empty, the built-in form is used instead.
    const BAN_APPEAL_FORM_URL = '';
    // Optional: link to the form's responses (Google Form > Responses > Link to Sheets).
    // The admin "Ban Appeal Form" button opens it. If left empty, it opens the in-app list.
    const BAN_FORM_RESPONSES_URL = '';

    function sendBanMessage(kind, fields) {
        const db = getDb();
        if (!db) return Promise.reject(new Error('Messages are unavailable right now.'));
        const ban = activeBan(lastBanData) || {};
        const banInfo = ban.permanent ? 'permanent' : (ban.until ? 'until ' + fmt(millis(ban.until)) : 'unknown');
        const label = kind === 'form' ? '[BAN APPEAL FORM]' : '[BANNED USER MESSAGE]';
        const lines = [label, 'Username: ' + (me() || 'Guest'), 'Ban: ' + banInfo, 'Reason on ban: ' + (ban.reason || DEFAULT_REASON), ''];
        fields.forEach((f) => lines.push(f.label + ': ' + f.value));
        return db.collection('contactMessages').add({
            name: (fields.name || me() || 'Banned user').slice(0, 100),
            email: (fields.email || 'no email').slice(0, 200),
            message: lines.join('\n').slice(0, 2000),
            username: me() || 'Guest',
            source: kind === 'form' ? 'ban-appeal-form' : 'ban-contact',
            bannedUser: true,
            createdAt: fsNs().FieldValue.serverTimestamp()
        });
    }

    function buildBanPanel(kind, onBack) {
        const isForm = kind === 'form';
        const panel = el('div', 'width:100%; max-width:420px; text-align:left;');
        panel.appendChild(el('h3', 'margin:0 0 12px; text-align:center;', isForm ? 'Appeal form' : 'Contact STEVEN'));

        const name = el('input', FIELD_CSS); name.placeholder = 'Your name'; name.maxLength = 100; name.value = me();
        const email = el('input', FIELD_CSS); email.type = 'email'; email.placeholder = 'Your email (so STEVEN can reply)'; email.maxLength = 200;
        const happened = el('textarea', FIELD_CSS + ' min-height:80px; resize:vertical;'); happened.maxLength = 600;
        happened.placeholder = isForm ? 'What happened? Explain your side.' : 'Tell STEVEN what happened and why you think your ban was a mistake';
        const why = el('textarea', FIELD_CSS + ' min-height:70px; resize:vertical;'); why.maxLength = 500;
        why.placeholder = 'Why should your ban be lifted?';
        const agree = el('label', 'display:flex; gap:8px; align-items:flex-start; margin:0 0 12px; color:#cbd5e1; font-size:13px;');
        const check = el('input'); check.type = 'checkbox'; check.style.marginTop = '2px';
        agree.append(check, el('span', '', 'I will follow the community guidelines.'));

        const status = el('p', 'margin:0 0 10px; min-height:18px; font-size:13px; text-align:center; color:#fca5a5;');
        const send = el('button', BTN_CSS + ' background:#22c55e; color:#fff; margin-bottom:8px;', isForm ? 'Submit form to STEVEN' : 'Send to STEVEN');
        send.type = 'button';
        const back = el('button', BTN_CSS + ' background:#334155; color:#fff;', 'Back');
        back.type = 'button';
        back.addEventListener('click', onBack);

        send.addEventListener('click', async () => {
            const emailValue = email.value.trim();
            const happenedValue = happened.value.trim();
            const whyValue = why.value.trim();
            if (!name.value.trim()) { status.textContent = 'Please enter your name.'; return; }
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue)) { status.textContent = 'Please enter a valid email.'; return; }
            if (!happenedValue) { status.textContent = isForm ? 'Please explain what happened.' : 'Please write a message.'; return; }
            if (isForm && !whyValue) { status.textContent = 'Please tell us why your ban should be lifted.'; return; }
            if (isForm && !check.checked) { status.textContent = 'Please tick the agreement box.'; return; }

            const fields = isForm
                ? [{ label: 'What happened', value: happenedValue }, { label: 'Why lift the ban', value: whyValue }]
                : [{ label: 'Message', value: happenedValue }];
            fields.name = name.value.trim();
            fields.email = emailValue;

            send.disabled = true;
            status.style.color = '#94a3b8';
            status.textContent = 'Sending...';
            try {
                await sendBanMessage(kind, fields);
                status.style.color = '#86efac';
                status.textContent = isForm
                    ? 'Form sent to STEVEN. Please wait for his reply.'
                    : 'Message sent to STEVEN. Please wait for his reply.';
                [name, email, happened, why, check, send].forEach((n) => { n.disabled = true; });
            } catch (error) {
                console.error('Ban message failed:', error);
                status.style.color = '#fca5a5';
                status.textContent = 'Could not send. Please try again.';
                send.disabled = false;
            }
        });

        if (isForm) panel.append(name, email, happened, why, agree, status, send, back);
        else panel.append(name, email, happened, status, send, back);
        return panel;
    }

    function showBanScreen(ban) {
        let overlay = document.getElementById('codmBanOverlay');
        if (!overlay) {
            overlay = el('div', 'position:fixed; inset:0; z-index:2147483000; background:#0f172a; color:#f8fafc; display:flex; flex-direction:column; align-items:center; justify-content:flex-start; overflow-y:auto; padding:32px 24px; text-align:center; font-family:inherit;');
            overlay.id = 'codmBanOverlay';

            const main = el('div', 'width:100%; max-width:420px; margin:auto 0; display:flex; flex-direction:column; align-items:center;');
            main.id = 'codmBanMain';
            main.appendChild(el('div', 'font-size:48px;', '⛔'));
            main.appendChild(el('h2', 'margin:12px 0 8px;', 'Your account is suspended'));
            const body = el('p', 'white-space:pre-line; color:#cbd5e1; max-width:420px; margin:0 0 18px;');
            body.id = 'codmBanText';
            main.appendChild(body);

            const panelHost = el('div', 'width:100%;');
            panelHost.id = 'codmBanPanel';
            const showMenu = () => { panelHost.replaceChildren(); buttons.style.display = 'flex'; };
            const openPanel = (kind) => { buttons.style.display = 'none'; panelHost.replaceChildren(buildBanPanel(kind, showMenu)); };

            const buttons = el('div', 'display:flex; flex-direction:column; gap:10px; width:100%;');
            const contact = el('button', BTN_CSS + ' background:#38bdf8; color:#0f172a;', 'Contact STEVEN');
            contact.type = 'button';
            contact.addEventListener('click', () => openPanel('contact'));
            const form = el('button', BTN_CSS + ' background:#f59e0b; color:#0f172a;', 'Fill This Form');
            form.type = 'button';
            form.addEventListener('click', () => {
                if (BAN_APPEAL_FORM_URL) window.open(BAN_APPEAL_FORM_URL, '_blank', 'noopener');
                else openPanel('form');
            });
            const out = el('button', BTN_CSS + ' background:#ff4655; color:#fff;', 'Log out');
            out.type = 'button';
            out.addEventListener('click', () => { if (typeof handleLogout === 'function') handleLogout(); });
            buttons.append(contact, form, out);

            main.append(buttons, panelHost);
            overlay.appendChild(main);
            document.body.appendChild(overlay);
        }
        document.getElementById('codmBanText').textContent = banText(ban);
        overlay.style.display = 'flex';
    }
    function hideBanScreen() {
        const overlay = document.getElementById('codmBanOverlay');
        if (overlay) overlay.style.display = 'none';
    }

    // Live listener: ban appears/disappears without a refresh.
    let banUnsub = null;
    let banEvalTimer = null;
    let lastBanData = null;
    let lastBanAppeal = null;
    let banWatchedFor = '';
    function watchOwnBan(username) {
        const db = getDb();
        if (!db || !username || banWatchedFor === username) return;
        banWatchedFor = username;
        if (banUnsub) banUnsub();
        banUnsub = db.collection('users').doc(username).onSnapshot((snap) => {
            lastBanData = snap.exists ? snap.data().ban : null;
            lastBanAppeal = snap.exists ? snap.data().banAppeal || null : null;
            evaluateBan();
        }, (error) => console.error('Ban listener error:', error));
        if (banEvalTimer !== null) clearInterval(banEvalTimer);
        banEvalTimer = setInterval(evaluateBan, 30000); // catches expiry while the app is open
    }
    function evaluateBan() {
        const ban = activeBan(lastBanData);
        if (ban && !isAdminUserSafe()) { showBanScreen(ban); maybeShowDeclinePopup(); }
        else hideBanScreen();
    }

    // Popup shown to the banned user when STEVEN declines their message.
    function maybeShowDeclinePopup() {
        const a = lastBanAppeal;
        if (!a || a.status !== 'declined' || !a.message) return;
        const stamp = String(millis(a.at) || 0);
        if (stamp === '0') return; // server time not resolved yet; next snapshot will carry it
        let seen = '';
        try { seen = localStorage.getItem('codm_ban_decline_seen') || ''; } catch (e) { seen = ''; }
        if (seen === stamp) return;
        const overlay = document.getElementById('codmBanOverlay');
        if (!overlay || document.getElementById('codmBanDeclinePopup')) return;
        const backdrop = el('div', 'position:fixed; inset:0; z-index:2147483100; background:rgba(0,0,0,.7); display:flex; align-items:center; justify-content:center; padding:24px;');
        backdrop.id = 'codmBanDeclinePopup';
        const box = el('div', 'background:#1e293b; border:1px solid #ef4444; border-radius:12px; padding:20px; max-width:380px; width:100%; text-align:center; color:#f8fafc;');
        box.appendChild(el('div', 'font-size:36px;', '❌'));
        box.appendChild(el('h3', 'margin:8px 0;', 'Message from STEVEN'));
        box.appendChild(el('p', 'color:#cbd5e1; white-space:pre-line; margin:0 0 16px;', a.message));
        const ok = el('button', BTN_CSS + ' background:#ef4444; color:#fff;', 'OK');
        ok.type = 'button';
        ok.addEventListener('click', () => {
            try { localStorage.setItem('codm_ban_decline_seen', stamp); } catch (e) { /* ignore */ }
            backdrop.remove();
        });
        box.appendChild(ok);
        backdrop.appendChild(box);
        overlay.appendChild(backdrop);
    }
    function isAdminUserSafe() { return typeof isAdminUser === 'function' && isAdminUser(); }

    // ---------- Automatic upload screening ----------
    function resetUploadUi() {
        const modal = document.getElementById('uploadPreviewModal');
        if (modal) modal.style.display = 'none';
        const urlInput = document.getElementById('videoUrlInput');
        if (urlInput) urlInput.value = '';
        const fileInput = document.getElementById('videoFileInput');
        if (fileInput) fileInput.value = '';
        window.pendingVideoUrl = '';
        window.pendingVideoFile = null;
    }

    // Returns { verdict: 'pass' | 'review' | 'block', reasons: [] }
    async function screenUpload() {
        const reasons = [];
        const url = window.pendingVideoUrl || '';
        const file = window.pendingVideoFile || null;

        if (file && file.type && !file.type.startsWith('video/')) {
            return { verdict: 'block', reasons: ['File is not a video.'] };
        }

        const haystack = ((url.startsWith('data:') ? '' : url) + ' ' + (file ? file.name : '')).toLowerCase();
        REVIEW_TERMS.forEach((term) => { if (haystack.includes(term)) reasons.push('Matched term: ' + term); });
        if (reasons.length) return { verdict: 'review', reasons };

        if (MODERATION_ENDPOINT) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), MODERATION_TIMEOUT_MS);
            try {
                const response = await fetch(MODERATION_ENDPOINT, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        username: me(),
                        videoUrl: url.startsWith('data:') ? null : url,
                        dataUrl: url.startsWith('data:') && url.length < 1000000 ? url : null,
                        fileName: file ? file.name : null,
                        fileType: file ? file.type : null
                    }),
                    signal: controller.signal
                });
                // Read as text first so an HTML error page can never crash JSON parsing.
                const raw = await response.text();
                let result = null;
                try { result = JSON.parse(raw); } catch (parseError) { result = null; }
                if (!response.ok || !result || typeof result.verdict !== 'string') {
                    throw new Error('Moderation service returned an unusable response (HTTP ' + response.status + '). Check the endpoint URL/route.');
                }
                if (result.verdict === 'block') return { verdict: 'block', reasons: result.reasons || ['Blocked by moderation service.'] };
                if (result.verdict === 'review') return { verdict: 'review', reasons: result.reasons || ['Flagged by moderation service.'] };
            } catch (error) {
                console.warn('Moderation service unavailable:', error);
                if (!MODERATION_FAIL_OPEN) return { verdict: 'review', reasons: ['Moderation service unavailable.'] };
            } finally {
                clearTimeout(timer);
            }
        }
        return { verdict: 'pass', reasons: [] };
    }

    async function holdForReview(reasons) {
        const db = getDb();
        await db.collection('moderationQueue').add({
            user: me(),
            videoUrl: window.pendingVideoUrl || '',
            fileName: window.pendingVideoFile ? window.pendingVideoFile.name : '',
            reasons,
            status: 'pending',
            createdAt: fsNs().FieldValue.serverTimestamp()
        });
    }

    // Wrap the existing upload function.
    function wrapUpload() {
        const originalUpload = window.confirmUploadYes;
        if (typeof originalUpload !== 'function' || originalUpload.__banWrapped) return;
        const wrapped = async function () {
            if (!window.pendingVideoFile && !window.pendingVideoUrl) return;
            try {
                const ban = await fetchActiveBan(me());
                if (ban && !isAdminUserSafe()) {
                    showBanScreen(ban);
                    resetUploadUi();
                    return;
                }
                const result = await screenUpload();
                if (result.verdict === 'block') {
                    resetUploadUi();
                    alert('This upload was blocked: ' + result.reasons.join(' '));
                    return;
                }
                if (result.verdict === 'review') {
                    await holdForReview(result.reasons);
                    resetUploadUi();
                    alert('Your video was held for admin review before it can be published.');
                    return;
                }
            } catch (error) {
                console.error('Upload screening failed:', error);
                alert('Could not verify your account status. Please try again.');
                return;
            }
            return originalUpload.apply(this, arguments);
        };
        wrapped.__banWrapped = true;
        window.confirmUploadYes = wrapped;
    }

    // ---------- Admin: ban manager modal ----------
    function openBanManager() {
        if (!isAdminUserSafe()) { alert('Admin only.'); return; }
        const old = document.getElementById('codmBanManager');
        if (old) old.remove();

        const modal = el('div', 'position:fixed; inset:0; z-index:100005; background:rgba(0,0,0,.7); display:flex; align-items:center; justify-content:center; padding:12px;');
        modal.id = 'codmBanManager';
        const box = el('div', 'background:#1e293b; color:#f8fafc; width:min(480px,100%); max-height:90vh; overflow:auto; border-radius:12px; padding:16px; box-sizing:border-box;');
        modal.appendChild(box);
        modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });

        const header = el('div', 'display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;');
        header.appendChild(el('h3', 'margin:0;', '🔨 Ban manager'));
        const close = el('button', 'width:auto !important; flex:none; background:#334155; color:#fff; border:none; border-radius:6px; padding:6px 10px; cursor:pointer;', '✕');
        close.type = 'button';
        close.addEventListener('click', () => modal.remove());
        header.appendChild(close);
        box.appendChild(header);

        const inputCss = 'width:100%; box-sizing:border-box; padding:8px; margin:4px 0 10px; border-radius:6px; border:1px solid #475569; background:#0f172a; color:#f8fafc;';
        box.appendChild(el('label', 'font-size:12px; color:#94a3b8;', 'Username to ban'));
        const userInput = el('input', inputCss);
        userInput.id = 'codmBanUser';
        userInput.placeholder = 'Exact username';
        box.appendChild(userInput);

        box.appendChild(el('label', 'font-size:12px; color:#94a3b8;', 'Ban duration'));
        const select = el('select', inputCss);
        BAN_OPTIONS.forEach((o, i) => {
            const opt = document.createElement('option');
            opt.value = String(i);
            opt.textContent = o.label;
            if (o.days === 3) opt.selected = true;
            select.appendChild(opt);
        });
        box.appendChild(select);

        box.appendChild(el('label', 'font-size:12px; color:#94a3b8;', 'Reason'));
        const reasonInput = el('textarea', inputCss + ' min-height:60px;');
        reasonInput.value = DEFAULT_REASON;
        reasonInput.maxLength = 500;
        box.appendChild(reasonInput);

        const preview = el('div', 'background:#0f172a; border-left:3px solid #38bdf8; border-radius:4px; padding:8px; font-size:12px; color:#e2e8f0; white-space:pre-line; margin-bottom:10px; display:none;');
        box.appendChild(preview);

        const row = el('div', 'display:flex; gap:8px; margin-bottom:14px;');
        const previewBtn = el('button', 'flex:1; padding:9px; border:none; border-radius:6px; background:#38bdf8; color:#0f172a; font-weight:bold; cursor:pointer;', 'Preview');
        const applyBtn = el('button', 'flex:1; padding:9px; border:none; border-radius:6px; background:#ef4444; color:#fff; font-weight:bold; cursor:pointer; opacity:.5;', 'Apply ban');
        previewBtn.type = applyBtn.type = 'button';
        applyBtn.disabled = true;
        row.append(previewBtn, applyBtn);
        box.appendChild(row);

        function currentInputs() {
            const option = BAN_OPTIONS[Number(select.value)];
            return { target: userInput.value.trim(), option, reason: reasonInput.value.trim() || DEFAULT_REASON };
        }
        function validate(inputs) {
            if (!inputs.target) return 'Enter a username.';
            if (inputs.target.toUpperCase() === ADMIN_NAME || inputs.target === me()) return 'You cannot ban an admin or yourself.';
            return '';
        }
        function expiryOf(option) {
            return option.days === null ? null : Date.now() + option.days * DAY_MS;
        }

        previewBtn.addEventListener('click', async () => {
            const inputs = currentInputs();
            const problem = validate(inputs);
            if (problem) { alert(problem); return; }
            const snap = await getDb().collection('users').doc(inputs.target).get();
            if (!snap.exists) { alert('No user named "' + inputs.target + '" was found.'); return; }
            const expiry = expiryOf(inputs.option);
            preview.textContent = 'PREVIEW ONLY: no ban applied yet.\nUser: ' + inputs.target + '\nDuration: ' + inputs.option.label + '\nReason: ' + inputs.reason + '\nExpires: ' + (expiry ? fmt(expiry) : 'Never (permanent)');
            preview.style.display = 'block';
            applyBtn.disabled = false;
            applyBtn.style.opacity = '1';
        });

        applyBtn.addEventListener('click', async () => {
            const inputs = currentInputs();
            const problem = validate(inputs);
            if (problem) { alert(problem); return; }
            if (!confirm('Ban ' + inputs.target + ' (' + inputs.option.label + ')?')) return;
            try {
                await applyBan(inputs.target, inputs.option, inputs.reason);
                toast(inputs.target + ' banned (' + inputs.option.label + ').');
                applyBtn.disabled = true;
                applyBtn.style.opacity = '.5';
                preview.style.display = 'none';
                renderLists();
            } catch (error) {
                console.error('Ban failed:', error);
                alert('Ban failed: ' + (error.code || error.message));
            }
        });

        const bansTitle = el('h4', 'margin:6px 0;', 'Active bans');
        const bansList = el('div');
        const queueTitle = el('h4', 'margin:14px 0 6px;', 'Held for review');
        const queueList = el('div');
        box.append(bansTitle, bansList, queueTitle, queueList);
        document.body.appendChild(modal);

        function smallBtn(label, color, handler) {
            const b = el('button', 'width:auto !important; flex:none; padding:6px 10px; border:none; border-radius:6px; color:#fff; font-size:12px; font-weight:bold; cursor:pointer; background:' + color + ';', label);
            b.type = 'button';
            b.addEventListener('click', handler);
            return b;
        }

        async function renderLists() {
            const db = getDb();
            bansList.textContent = 'Loading...';
            queueList.textContent = 'Loading...';
            try {
                const users = await db.collection('users').get();
                bansList.replaceChildren();
                let count = 0;
                users.forEach((doc) => {
                    const ban = activeBan(doc.data().ban);
                    if (!ban) return;
                    count++;
                    const card = el('div', 'background:#0f172a; border-radius:8px; padding:8px; margin-bottom:8px; font-size:12px;');
                    card.appendChild(el('b', '', doc.id));
                    card.appendChild(el('div', 'color:#94a3b8; white-space:pre-line; margin:4px 0 6px;', banText(ban)));
                    card.appendChild(smallBtn('Lift ban', '#22c55e', async () => {
                        if (!confirm('Lift the ban on ' + doc.id + '?')) return;
                        await liftBan(doc.id);
                        renderLists();
                    }));
                    bansList.appendChild(card);
                });
                if (!count) bansList.appendChild(el('p', 'color:#94a3b8; font-size:12px; margin:0;', 'No active bans.'));
            } catch (error) {
                bansList.textContent = 'Could not load bans: ' + (error.code || error.message);
            }

            try {
                const queue = await db.collection('moderationQueue').where('status', '==', 'pending').get();
                queueList.replaceChildren();
                if (queue.empty) queueList.appendChild(el('p', 'color:#94a3b8; font-size:12px; margin:0;', 'Nothing waiting.'));
                queue.forEach((doc) => {
                    const item = doc.data();
                    const card = el('div', 'background:#0f172a; border:1px solid #eab308; border-radius:8px; padding:8px; margin-bottom:8px; font-size:12px;');
                    card.appendChild(el('b', '', item.user || 'Unknown'));
                    card.appendChild(el('div', 'color:#fbbf24; margin:4px 0;', (item.reasons || []).join(' ')));
                    if (/^https?:\/\//i.test(item.videoUrl || '')) {
                        const link = el('a', 'color:#38bdf8; display:inline-block; margin-bottom:6px;', '▶ Open video');
                        link.href = item.videoUrl;
                        link.target = '_blank';
                        link.rel = 'noopener noreferrer';
                        card.appendChild(link);
                    }
                    const actions = el('div', 'display:flex; gap:6px; flex-wrap:wrap;');
                    actions.appendChild(smallBtn('✅ Approve & publish', '#22c55e', async () => {
                        await db.collection('posts').add({
                            user: item.user, videoUrl: item.videoUrl, caption: 'Check out this video clip!',
                            likes: [], reactions: {}, timestamp: fsNs().FieldValue.serverTimestamp()
                        });
                        await doc.ref.update({ status: 'approved', reviewedBy: me() });
                        renderLists();
                    }));
                    actions.appendChild(smallBtn('🗑 Reject', '#ef4444', async () => {
                        await doc.ref.update({ status: 'rejected', reviewedBy: me() });
                        renderLists();
                    }));
                    actions.appendChild(smallBtn('🔨 Ban uploader', '#f59e0b', () => {
                        userInput.value = item.user || '';
                        userInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }));
                    card.appendChild(actions);
                    queueList.appendChild(card);
                });
            } catch (error) {
                queueList.textContent = 'Could not load queue: ' + (error.code || error.message);
            }
        }
        renderLists();
    }

    async function applyBan(target, option, reason) {
        const db = getDb();
        const ns = fsNs();
        const ban = {
            permanent: option.days === null,
            until: option.days === null ? null : ns.Timestamp.fromMillis(Date.now() + option.days * DAY_MS),
            durationDays: option.days,
            reason,
            by: me(),
            createdAt: ns.FieldValue.serverTimestamp()
        };
        await db.collection('users').doc(target).set({ ban }, { merge: true });
        await db.collection('moderationLog').add({
            action: 'ban', target, durationDays: option.days, permanent: option.days === null,
            reason, admin: me(), createdAt: ns.FieldValue.serverTimestamp()
        });
    }

    async function liftBan(target) {
        const db = getDb();
        const ns = fsNs();
        await db.collection('users').doc(target).update({ ban: ns.FieldValue.delete() });
        await db.collection('moderationLog').add({
            action: 'unban', target, admin: me(), createdAt: ns.FieldValue.serverTimestamp()
        });
    }

    // Admin decision on a "Contact STEVEN" message from a banned user.
    // 'accept'  -> ban is lifted automatically.
    // 'decline' -> user gets a popup: "I can't accept that. You are still banned for: <exact ban reason>".
    async function decideBanContact(messageId, target, decision) {
        if (!isAdminUserSafe()) throw new Error('Admin only.');
        const db = getDb();
        const ns = fsNs();
        const msgRef = db.collection('contactMessages').doc(messageId);
        if (decision === 'accept') {
            await liftBan(target);
            await db.collection('users').doc(target).set({ banAppeal: ns.FieldValue.delete() }, { merge: true });
            await msgRef.update({ decision: 'accepted', decidedBy: me(), decidedAt: ns.FieldValue.serverTimestamp() });
            return { status: 'accepted' };
        }
        const snap = await db.collection('users').doc(target).get();
        const ban = snap.exists ? activeBan(snap.data().ban) : null;
        if (!ban) {
            await msgRef.update({ decision: 'accepted', decidedBy: me(), decidedAt: ns.FieldValue.serverTimestamp(), note: 'ban already over' });
            return { status: 'no-ban' };
        }
        const reason = ban.reason || DEFAULT_REASON;
        const message = "I can't accept that. You are still banned for: " + reason;
        await db.collection('users').doc(target).set({
            banAppeal: { status: 'declined', message, reason, by: me(), at: ns.FieldValue.serverTimestamp() }
        }, { merge: true });
        await msgRef.update({ decision: 'declined', decidedBy: me(), decidedAt: ns.FieldValue.serverTimestamp(), declineReason: reason });
        return { status: 'declined', reason };
    }

    function ensureAdminButton() {
        // The Ban manager button lives in the Admin tab, under the CCTV / Posts / System tabs.
        const old = document.getElementById('codmBanManagerBtn');
        if (!isAdminUserSafe()) { if (old) old.remove(); return; }
        const tabRow = document.getElementById('adminTabCctv') && document.getElementById('adminTabCctv').parentElement;
        if (!tabRow || !tabRow.parentElement) return;
        if (old && old.previousElementSibling === tabRow) return;   // already in place
        if (old) old.remove();                                      // also removes the old floating button
        const button = el('button', 'width:100%; margin:0 0 12px; padding:10px; border:none; border-radius:6px; background:#ef4444; color:#fff; font-weight:bold; font-size:13px; cursor:pointer;', '🔨 Ban manager');
        button.id = 'codmBanManagerBtn';
        button.type = 'button';
        button.addEventListener('click', openBanManager);
        tabRow.insertAdjacentElement('afterend', button);
    }

    // ---------- Hook into the existing login flow ----------
    function wrapInitializeAppView() {
        const original = window.initializeAppView;
        if (typeof original !== 'function' || original.__banWrapped) return;
        const wrapped = function (username) {
            const result = original.apply(this, arguments);
            const name = (username || me()).trim();
            watchOwnBan(name);
            ensureAdminButton();
            return result;
        };
        wrapped.__banWrapped = true;
        window.initializeAppView = wrapped;
    }

    wrapInitializeAppView();
    wrapUpload();
    // Re-wrap after DOM load in case your page redefines the upload function later.
    window.addEventListener('DOMContentLoaded', () => {
        wrapUpload();
        const name = me();
        if (name) { watchOwnBan(name); ensureAdminButton(); }
    });
    setTimeout(wrapUpload, 1500);

    window.addEventListener('codm:auth-change', (e) => {
        const name = (e && e.detail ? String(e.detail) : me()).trim();
        if (name && name !== banWatchedFor) watchOwnBan(name);
        ensureAdminButton();
    });
    setInterval(() => {
        const name = me();
        if (name && name !== banWatchedFor) watchOwnBan(name);
        ensureAdminButton();
    }, 15000);

    window.CodmBans = { formResponsesUrl: BAN_FORM_RESPONSES_URL, decideBanContact, openBanManager, applyBan, liftBan, fetchActiveBan };
})();

// =====================================================================
// OVERLAY FEATURES (Android only): floating mini-player, call-style admin
// alert over the lock screen, lock-screen mode. Needs the native
// "CodmOverlay" Capacitor plugin (see android-overlay/ folder).
// =====================================================================
(function () {
    'use strict';

    const cap = window.Capacitor;
    const isAndroid = !!(cap && typeof cap.getPlatform === 'function' && cap.getPlatform() === 'android');
    let plugin = null;
    if (isAndroid) {
        try {
            plugin = typeof cap.registerPlugin === 'function' ? cap.registerPlugin('CodmOverlay') : (cap.Plugins && cap.Plugins.CodmOverlay);
        } catch (e) { plugin = null; }
    }

    function toast(message) {
        if (typeof showWelcomeToast === 'function') showWelcomeToast(message);
        else alert(message);
    }
    function toEmbedUrl(url) {
        if (!url) return url;
        if (url.includes('shorts/')) return 'https://www.youtube.com/embed/' + url.split('shorts/')[1].split('?')[0];
        if (url.includes('watch?v=')) return 'https://www.youtube.com/embed/' + url.split('watch?v=')[1].split('&')[0];
        if (url.includes('youtu.be/')) return 'https://www.youtube.com/embed/' + url.split('youtu.be/')[1].split('?')[0];
        return url;
    }

    const api = {
        available: !!plugin,

        // Asks for "Display over other apps" if needed. Resolves true when granted.
        async ensureOverlayPermission() {
            if (!plugin) return false;
            const state = await plugin.hasOverlayPermission();
            if (state.granted) return true;
            toast('Turn on "Display over other apps" for CodmCinema, then come back and try again.');
            await plugin.requestOverlayPermission();
            return false;
        },

        // Floating, draggable mini-player that stays on top of other apps.
        async popOut(url, title) {
            if (!plugin) { toast('Pop-out is only available in the Android app.'); return; }
            if (!url) return;
            if (!(await api.ensureOverlayPermission())) return;
            try {
                await plugin.showMiniPlayer({ url: toEmbedUrl(url), title: title || 'CodmCinema' });
                toast('Mini-player opened. Drag the top bar to move it.');
            } catch (error) {
                console.error('Mini-player failed:', error);
                toast('Could not open the mini-player.');
            }
        },
        closeMini() { return plugin ? plugin.hideMiniPlayer() : Promise.resolve(); },

        // Incoming-call-style alert (pops over the lock screen if the phone allows it).
        alert(title, message) {
            if (plugin) return plugin.showCallAlert({ title: title || 'Notice from STEVEN', message: message || '' });
            toast((title ? title + ': ' : '') + (message || ''));
            return Promise.resolve();
        },

        // Lets the MAIN app window show over the lock screen. Leave off unless you really need it.
        lockScreen(enabled) { return plugin ? plugin.setLockScreenMode({ enabled: !!enabled }) : Promise.resolve(); },
        openFullScreenSettings() { return plugin ? plugin.openFullScreenIntentSettings() : Promise.resolve(); },
        openAppSettings() { return plugin ? plugin.openAppSettings() : Promise.resolve(); }
    };
    window.CodmOverlay = api;

    // ---------- Admin buttons ----------
    window.adminTestAlert = function () {
        api.alert('Test notice from STEVEN', 'This is how an admin alert looks. Lock your phone and try again to see it over the lock screen.');
    };
    window.adminOverlaySetup = async function () {
        if (!plugin) { toast('Only available in the Android app.'); return; }
        const ok = await api.ensureOverlayPermission();
        if (ok) {
            toast('Overlay permission is on. Opening settings for lock-screen / full-screen alerts.');
            await api.openFullScreenSettings();
        }
    };

    // Admin writes an alert; every open app shows it call-style.
    window.adminSendAlert = async function () {
        if (typeof isAdminUser !== 'function' || !isAdminUser()) { toast('Admin only.'); return; }
        const title = (prompt('Alert title (shown big):', 'Notice from STEVEN') || '').trim();
        if (!title) return;
        const message = (prompt('Alert message:') || '').trim();
        if (!message) return;
        try {
            await window.firebase.firestore().collection('adminAlerts').add({
                title: title.slice(0, 80),
                message: message.slice(0, 400),
                from: (localStorage.getItem('codm_username') || 'STEVEN'),
                createdAt: window.firebase.firestore.FieldValue.serverTimestamp()
            });
            toast('Alert sent to everyone who has the app open.');
        } catch (error) {
            console.error('Alert send failed:', error);
            toast('Could not send the alert.');
        }
    };

    // Save this phone's push token on the user's account so the admin can send alerts to a closed app.
    let savedKey = '';   // "user|token": re-saves when the token refreshes OR another account logs in on this phone
    async function saveFcmToken() {
        const me = (localStorage.getItem('codm_username') || '').trim();
        let token = '';
        try { token = localStorage.getItem('codm_fcm_token') || ''; } catch (e) { token = ''; }
        const key = me + '|' + token;
        if (!me || !token || key === savedKey || !window.firebase || !window.firebase.firestore) return;
        try {
            const usersRef = window.firebase.firestore().collection('users');
            await usersRef.doc(me).set({
                fcmToken: token,
                fcmUpdatedAt: window.firebase.firestore.FieldValue.serverTimestamp()
            }, { merge: true });
            savedKey = key;

            // This phone now belongs to `me`. If another account used it before, stop that
            // account's calls from ringing this phone (only if its stored token is this same token).
            let previousOwner = '';
            try { previousOwner = localStorage.getItem('codm_fcm_owner') || ''; } catch (e) { previousOwner = ''; }
            if (previousOwner && previousOwner !== me) {
                try {
                    const previousSnap = await usersRef.doc(previousOwner).get();
                    if (previousSnap.exists && previousSnap.data().fcmToken === token) {
                        await usersRef.doc(previousOwner).update({ fcmToken: window.firebase.firestore.FieldValue.delete() });
                    }
                } catch (e) { /* not critical */ }
            }
            try { localStorage.setItem('codm_fcm_owner', me); } catch (e) { /* ignore */ }
        } catch (error) {
            console.warn('Could not save push token:', error); // usually Firestore rules
        }
    }
    window.__saveFcmToken = saveFcmToken;
    if (isAndroid) setInterval(saveFcmToken, 15000);

    // Everyone listens for new alerts (only ones created after the app started).
    let listening = false;
    function startAlertListener() {
        if (listening || !window.firebase || !window.firebase.firestore) return;
        const me = (localStorage.getItem('codm_username') || '').trim();
        if (!me) return;
        listening = true;
        const startedAt = Date.now() - 5000;
        window.firebase.firestore().collection('adminAlerts').orderBy('createdAt', 'desc').limit(1)
            .onSnapshot((snap) => {
                snap.docChanges().forEach((change) => {
                    if (change.type !== 'added') return;
                    const d = change.doc.data();
                    const ms = d.createdAt && typeof d.createdAt.toMillis === 'function' ? d.createdAt.toMillis() : 0;
                    if (!ms || ms < startedAt || d.from === me) return;
                    let seen = '';
                    try { seen = localStorage.getItem('codm_last_alert') || ''; } catch (e) { seen = ''; }
                    if (seen === change.doc.id) return;
                    try { localStorage.setItem('codm_last_alert', change.doc.id); } catch (e) { /* ignore */ }
                    api.alert(d.title, d.message);
                });
            }, (error) => { listening = false; console.warn('Alert listener error:', error); });
    }
    if (isAndroid) {
        const timer = setInterval(() => {
            startAlertListener();
            if (listening) clearInterval(timer);
        }, 2000);
    }
})();


// ================= NETWORK MONITOR: offline / no internet / servers unreachable =================
const NET = { state: 'checking', busy: false, again: false, timer: null, dismissed: false, last: null };
window.__codmOffline = false;
window.__codmNetState = 'checking';

let capNetType = null;
function netLabel() {
    const t = capNetType || (navigator.connection || {}).type;
    if (t === 'wifi') return 'Wi-Fi';
    if (t === 'cellular') return 'Mobile data';
    return 'Your network';
}

function initCapacitorNetwork() {
    try {
        const N = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Network;
        if (!N) return;
        Promise.resolve(N.getStatus()).then((s) => { capNetType = s.connectionType; }).catch(() => {});
        Promise.resolve(N.addListener('networkStatusChange', (s) => { capNetType = s.connectionType; checkNetwork(false); })).catch(() => {});
    } catch (e) { /* plugin not installed: browser detection is used instead */ }
}

async function probeUrl(url, ms) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    try {
        await fetch(url + (url.includes('?') ? '&' : '?') + '_=' + Date.now(), { mode: 'no-cors', cache: 'no-store', signal: ctl.signal });
        return true;
    } catch (e) {
        return false;
    } finally {
        clearTimeout(t);
    }
}

async function probeNetwork() {
    if (navigator.onLine === false) return { device: false, internet: false, servers: false };
    const [a, b, servers] = await Promise.all([
        probeUrl('https://www.gstatic.com/generate_204', 5000),
        probeUrl('https://cp.cloudflare.com/generate_204', 5000),
        // Google's own connectivity endpoint: answers 204 (no console errors).
        // Firestore's own addresses all answer 404/403 to a plain request, so this checks
        // that Google's servers are reachable, which Firestore depends on.
        probeUrl('https://www.google.com/generate_204', 5000)
    ]);
    return { device: true, internet: a || b || servers, servers };
}

function classifyNet(r) {
    if (!r.device) return 'offline';
    if (!r.internet) return 'no-internet';
    if (!r.servers) return 'server-down';
    return 'online';
}

function netCopy(state) {
    if (state === 'offline') return ['📴', "You're offline", 'No Wi-Fi or mobile data connection was found. Offline mode is on.'];
    if (state === 'no-internet') return ['📶', netLabel() + ' connected, no internet', 'Your device is connected but nothing is getting through. Check your router or your mobile data load. Offline mode is on.'];
    return ['🛰️', "Can't reach our servers", netLabel() + ' works, but the CodmCinema servers are not responding. They may be down or blocked on this network. Offline mode is on.'];
}

function ensureNetBanner() {
    let el = document.getElementById('netBanner');
    if (!el) {
        el = document.createElement('div');
        el.id = 'netBanner';
        el.className = 'net-banner';
        el.innerHTML = '<span class="net-banner-text"></span><button type="button" class="net-banner-btn">Retry</button>';
        el.querySelector('button').onclick = () => checkNetwork(true);
        document.body.insertBefore(el, document.body.firstChild);
    }
    return el;
}

function closeNetPopup() {
    const p = document.getElementById('netPopup');
    if (p) p.remove();
}

function showNetPopup(state) {
    closeNetPopup();
    const [icon, title, msg] = netCopy(state);
    const r = NET.last || {};
    const row = (label, ok) => '<div class="net-row"><span>' + label + '</span><b class="' + (ok ? 'ok' : 'bad') + '">' + (ok ? 'OK' : 'FAILED') + '</b></div>';
    const o = document.createElement('div');
    o.id = 'netPopup';
    o.className = 'net-overlay';
    o.innerHTML = '<div class="net-box" role="alertdialog" aria-modal="true"><div class="net-icon"></div><h3></h3><p></p><div class="net-rows">' +
        row('Device network', r.device) + row('Internet', r.internet) + row('CodmCinema servers', r.servers) +
        '</div><div class="net-actions"><button type="button" class="net-retry">Retry now</button><button type="button" class="net-offline">Continue offline</button></div></div>';
    o.querySelector('.net-icon').textContent = icon;
    o.querySelector('h3').textContent = title;
    o.querySelector('p').textContent = msg;
    o.querySelector('.net-retry').onclick = async (e) => { e.target.textContent = 'Checking...'; await checkNetwork(true); if (NET.state !== 'online') { const b = document.querySelector('#netPopup .net-retry'); if (b) b.textContent = 'Retry now'; } };
    o.querySelector('.net-offline').onclick = () => { NET.dismissed = true; closeNetPopup(); };
    document.body.appendChild(o);
}

async function applyNetState(next, r) {
    const wasOffline = window.__codmOffline === true;
    const prev = NET.state;
    const offline = next !== 'online';
    NET.state = next;
    NET.last = r;
    window.__codmOffline = offline;
    window.__codmNetState = next;

    if (offline !== wasOffline) {
        try {
            const fs = window.firebase && window.firebase.firestore ? window.firebase.firestore() : null;
            if (fs) { if (offline) await fs.disableNetwork(); else await fs.enableNetwork(); }
        } catch (e) { console.warn('Firestore network toggle failed:', e); }
    }

    const banner = ensureNetBanner();
    if (offline) {
        banner.dataset.state = next;
        banner.querySelector('.net-banner-text').textContent = netCopy(next)[1] + ' - OFFLINE MODE';
        banner.style.display = 'flex';
        if (next !== prev && !NET.dismissed) showNetPopup(next);
    } else {
        banner.style.display = 'none';
        closeNetPopup();
        NET.dismissed = false;
        if (wasOffline) {
            if (typeof showWelcomeToast === 'function') showWelcomeToast('Back online! Reconnected.');
            if (currentUser) initHeartbeatPresence();
            if (typeof loadGlobalVideoFeed === 'function') { try { loadGlobalVideoFeed(true); } catch (e) { /* ignore */ } }
        }
    }
}

function scheduleNetCheck() {
    clearTimeout(NET.timer);
    NET.timer = setTimeout(() => checkNetwork(false), window.__codmOffline ? 5000 : 20000);
}

async function checkNetwork(manual) {
    if (NET.busy) { NET.again = true; return; }
    NET.busy = true;
    try {
        let r = await probeNetwork();
        let next = classifyNet(r);
        if (next !== 'online' && NET.state === 'online' && !manual) {
            await new Promise((res) => setTimeout(res, 1500)); // avoid false alarms from a single blip
            r = await probeNetwork();
            next = classifyNet(r);
        }
        await applyNetState(next, r);
    } catch (e) {
        console.warn('Network check failed:', e);
    } finally {
        NET.busy = false;
        scheduleNetCheck();
        if (NET.again) { NET.again = false; checkNetwork(false); }
    }
}

function startNetworkMonitor() {
    window.addEventListener('online', () => checkNetwork(false));
    window.addEventListener('offline', () => checkNetwork(false));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) checkNetwork(false); });
    if (navigator.connection && navigator.connection.addEventListener) navigator.connection.addEventListener('change', () => checkNetwork(false));
    initCapacitorNetwork();
    checkNetwork(false); // runs right when the app opens
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startNetworkMonitor);
else startNetworkMonitor();

// =====================================================================
// UNREAD COUNTERS (private chats). Reusable for squad / guild chats:
//   window.CodmUnread.bump('squad_<id>')   when a message arrives and that chat is NOT open
//   window.CodmUnread.clear('squad_<id>')  when the user opens that chat
//   window.CodmUnread.makeBadge('squad_<id>') returns a badge <span> to put in the tab / list row
// Counts are saved per account in localStorage, so they survive app restarts.
// =====================================================================
function codmUnreadUser() { return (localStorage.getItem('codm_username') || '').trim(); }
function codmUnreadLoad(name) {
    try { return JSON.parse(localStorage.getItem('codm_' + name + '_' + codmUnreadUser()) || '{}') || {}; } catch (e) { return {}; }
}
function codmUnreadSave(name, value) {
    try { localStorage.setItem('codm_' + name + '_' + codmUnreadUser(), JSON.stringify(value)); } catch (e) { /* ignore */ }
}
function codmUnreadCount(room) { return Number(codmUnreadLoad('unread')[room]) || 0; }
function codmUnreadSeenAt(room) { return Number(codmUnreadLoad('seen')[room]) || 0; }
function codmUnreadTotal() {
    const all = codmUnreadLoad('unread');
    return Object.keys(all).reduce((sum, key) => sum + (Number(all[key]) || 0), 0);
}
function codmUnreadRefresh() {
    try { unreadMessageCount = codmUnreadTotal(); updateChatBadge(); } catch (e) { /* ignore */ }
    const all = codmUnreadLoad('unread');
    document.querySelectorAll('[data-unread-room]').forEach((el) => {
        const n = Number(all[el.getAttribute('data-unread-room')]) || 0;
        el.textContent = n > 99 ? '99+' : String(n);
        el.style.display = n > 0 ? 'inline-flex' : 'none';
    });
}
function codmUnreadBump(room, by) {
    if (!room || !codmUnreadUser()) return;
    const all = codmUnreadLoad('unread');
    all[room] = (Number(all[room]) || 0) + (by || 1);
    codmUnreadSave('unread', all);
    codmUnreadRefresh();
}
function codmUnreadEnsure(room, minimum) {
    if (!room || !codmUnreadUser()) return;
    const all = codmUnreadLoad('unread');
    if ((Number(all[room]) || 0) >= minimum) return;
    all[room] = minimum;
    codmUnreadSave('unread', all);
    codmUnreadRefresh();
}
function codmUnreadClear(room) {
    if (!room || !codmUnreadUser()) return;
    const all = codmUnreadLoad('unread');
    delete all[room];
    codmUnreadSave('unread', all);
    const seen = codmUnreadLoad('seen');
    seen[room] = Date.now();
    codmUnreadSave('seen', seen);
    codmUnreadRefresh();
}
function codmUnreadMakeBadge(room) {
    const el = document.createElement('span');
    el.setAttribute('data-unread-room', room);
    el.setAttribute('role', 'status');
    el.style.cssText = 'min-width: 20px; height: 20px; padding: 0 6px; border-radius: 10px; background: #ef4444; color: #fff; font-size: 11px; font-weight: 700; align-items: center; justify-content: center; margin-right: 8px; box-sizing: border-box;';
    const n = codmUnreadCount(room);
    el.textContent = n > 99 ? '99+' : String(n);
    el.style.display = n > 0 ? 'inline-flex' : 'none';
    return el;
}
window.CodmUnread = {
    bump: codmUnreadBump, clear: codmUnreadClear, count: codmUnreadCount,
    total: codmUnreadTotal, makeBadge: codmUnreadMakeBadge, refresh: codmUnreadRefresh
};

// =====================================================================
// CALL DIAGNOSTICS: which network path carried the call (host = same Wi-Fi, srflx = direct over
// internet, relay = through the TURN server). Check the console, or set
// localStorage.setItem('codm_debug_call','1') to also see a toast after each call connects.
// =====================================================================
async function reportCallPath(connection) {
    try {
        const stats = await connection.getStats();
        let pair = null;
        stats.forEach((r) => { if (r.type === 'transport' && r.selectedCandidatePairId) pair = stats.get(r.selectedCandidatePairId); });
        if (!pair) stats.forEach((r) => { if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') pair = r; });
        if (!pair) return;
        const local = stats.get(pair.localCandidateId) || {};
        const remote = stats.get(pair.remoteCandidateId) || {};
        const info = {
            local: local.candidateType, localNetwork: local.networkType, protocol: local.protocol,
            remote: remote.candidateType,
            rttMs: pair.currentRoundTripTime ? Math.round(pair.currentRoundTripTime * 1000) : null
        };
        window.__lastCallPath = info;
        console.log('[call] media path:', info);
        if (localStorage.getItem('codm_debug_call') === '1' && typeof showWelcomeToast === 'function') {
            showWelcomeToast('Call path: ' + info.local + ' / ' + info.remote + ' (' + (info.localNetwork || '?') + ', ' + info.protocol + ')');
        }
    } catch (e) { /* diagnostics only */ }
}

// =====================================================================
// FIREBASE AUTH through the Worker (uid = username). Needs CALL_PUSH_URL set.
// =====================================================================
// While false, a failed Firebase sign-in (for example a bad apiKey) does NOT block login.
// Set to true only AFTER the apiKey works and the strict Firestore rules (rules-v2-auth) are published.
const CODM_AUTH_STRICT = false;
function codmAuthEnabled() {
    return typeof CALL_PUSH_URL === 'string' && CALL_PUSH_URL && !CALL_PUSH_URL.includes('YOUR-WORKER');
}
async function codmAuthApi(kind, payload) {
    const res = await fetch(CALL_PUSH_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ kind }, payload))
    });
    return res.json();
}
let codmAuthSdkPromise = null;
function codmEnsureAuthSdk() {
    if (window.firebase && window.firebase.auth) return Promise.resolve();
    if (!codmAuthSdkPromise) {
        codmAuthSdkPromise = new Promise((resolve, reject) => {
            const version = window.firebase.SDK_VERSION || '';
            const file = version.startsWith('8.') ? 'firebase-auth.js' : 'firebase-auth-compat.js';
            const s = document.createElement('script');
            s.src = 'https://www.gstatic.com/firebasejs/' + version + '/' + file;
            s.onload = () => resolve();
            s.onerror = () => { codmAuthSdkPromise = null; reject(new Error('Could not load Firebase Auth')); };
            document.head.appendChild(s);
        });
    }
    return codmAuthSdkPromise;
}
async function codmSignIn(token) {
    try {
        await codmEnsureAuthSdk();
        await window.firebase.auth().signInWithCustomToken(token);
    } catch (error) {
        console.error('Firebase sign-in failed:', error && error.code, error && error.message);
        if (CODM_AUTH_STRICT) throw error;
        showWelcomeToast('Logged in without secure session (check apiKey in index.html).');
    }
}
async function codmHasAuthSession(name) {
    try {
        await codmEnsureAuthSdk();
        const auth = window.firebase.auth();
        const user = await new Promise((resolve) => {
            const stop = auth.onAuthStateChanged((u) => { stop(); resolve(u); });
        });
        return (!!user && user.uid === name) || !CODM_AUTH_STRICT;
    } catch (e) { return true; } // SDK blocked: don't lock people out
}
// returns true when logged in, false when cancelled / failed (message already shown)
async function codmWorkerLogin(name, userData) {
    let pre;
    try { pre = await codmAuthApi('prelogin', { name }); } catch (e) { alert('No connection. Please try again.'); return false; }
    if (!pre.ok) { alert('Login is unavailable right now.'); return false; }
    if (pre.exists) {
        const pin = await askPin('PIN for ' + name, 'This name is protected. Enter its PIN to continue.', false);
        if (pin === null) return false;
        const res = await codmAuthApi('login', { name, K: await hashPin(pin, pre.salt, pre.iter) });
        if (!res.ok) { alert(res.error === 'locked' ? 'Too many wrong PINs. Try again in a minute.' : 'Wrong PIN.'); return false; }
        await codmSignIn(res.token);
        // Phone verification: accounts that still owe it (required mode) are asked again here.
        if (window.CodmPhone && userData && userData.needsPhone === true && !(await window.CodmPhone.afterLogin(name, { isNew: false, userData }))) return false;
        return true;
    }
    const last = userData.lastSeen && userData.lastSeen.toMillis ? userData.lastSeen.toMillis() : 0;
    const live = userData.activeSession && userData.activeSession.id !== SESSION_ID && Date.now() - last < 30000;
    if (live) { alert('This name is being used right now by another player. Please pick a different username.'); return false; }
    const pin = await askPin('Create a PIN for ' + name, 'Nobody else can log in as ' + name + ' without this PIN. Do not forget it.', true);
    if (pin === null) return false;
    const salt = randomSalt();
    const res = await codmAuthApi('register', { name, salt, iter: PIN_ITER, K: await hashPin(pin, salt, PIN_ITER) });
    if (!res.ok) { alert(res.error === 'name_taken' ? 'That name was just taken. Try another.' : 'Could not create the account.'); return false; }
    await codmSignIn(res.token);
    // Phone verification at sign-up (see PHONE_MODE in the phone verification module at the end of this file).
    if (window.CodmPhone && !(await window.CodmPhone.afterLogin(name, { isNew: true, userData: {} }))) return false;
    return true;
}

// =====================================================================
// SQUAD / GUILD CHAT UNREAD. Call once per room when its chat code starts listening:
//   CodmUnread.watch('squad_<id>', db.collection('squads').doc(id).collection('messages'),
//       { me: currentUser, isOpen: () => currentSquadId === id })
// and call CodmUnread.clear('squad_<id>') when the user opens that room.
// options: senderField (default 'sender'), timeField (default 'createdAt')
// =====================================================================
window.CodmUnread.watch = function (key, query, options) {
    const o = Object.assign({ me: '', senderField: 'sender', timeField: 'createdAt', isOpen: () => false }, options || {});
    let first = true;
    return query.orderBy(o.timeField, 'desc').limit(20).onSnapshot((snap) => {
        const millis = (d) => { const v = d.get(o.timeField); return v && v.toMillis ? v.toMillis() : 0; };
        snap.docChanges().forEach((change) => {
            if (change.type !== 'added') return;
            const d = change.doc;
            if (d.get(o.senderField) === o.me) return;
            if (o.isOpen()) { codmUnreadClear(key); return; }
            if (first) { if (millis(d) > codmUnreadSeenAt(key)) codmUnreadEnsure(key, 1); }
            else codmUnreadBump(key);
        });
        first = false;
    }, (e) => console.warn('Unread watcher error (' + key + '):', e));
};

// =====================================================================
// CALL HISTORY: filters, missed-call count, call back button
// =====================================================================
let codmCallFilter = 'all';
function codmCallKind(r) {
    if (r.type === 'Missed Call' || r.status === 'missed') return 'missed';
    if (r.type === 'Declined Call' || r.status === 'rejected') return 'declined';
    if (r.type === 'Call Canceled' || r.status === 'canceled') return 'canceled';
    return 'completed';
}
function codmCallTime(r) {
    const v = r.endedAt || r.createdAt;
    return v && v.toMillis ? v.toMillis() : 0;
}
function codmCallHistoryChrome(list, me, records, rerender) {
    const parent = list.parentNode;
    if (!parent) return records;
    let bar = parent.querySelector(':scope > .codm-call-filters');
    if (!bar) {
        bar = document.createElement('div');
        bar.className = 'codm-call-filters';
        bar.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;margin:8px 0;';
        [['all', 'All'], ['missed', 'Missed'], ['declined', 'Declined'], ['completed', 'Completed']].forEach((pair) => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.dataset.filter = pair[0];
            chip.dataset.label = pair[1];
            chip.style.cssText = 'width:auto;margin:0;padding:6px 12px;border-radius:99px;font-size:12px;cursor:pointer;border:1px solid #334155;';
            chip.addEventListener('click', () => { codmCallFilter = pair[0]; if (bar._rerender) bar._rerender(); });
            bar.appendChild(chip);
        });
        parent.insertBefore(bar, list);
        if ('IntersectionObserver' in window) {   // looking at the list = missed calls seen
            new IntersectionObserver((entries) => {
                if (entries.some((e) => e.isIntersecting) && bar._me) {
                    try { localStorage.setItem('codm_calls_seen_' + bar._me, String(Date.now())); } catch (e) { /* ignore */ }
                    setTimeout(() => { if (bar._rerender) bar._rerender(); }, 1500);
                }
            }).observe(list);
        }
    }
    bar._rerender = rerender;
    bar._me = me;
    let seen = 0;
    try { seen = Number(localStorage.getItem('codm_calls_seen_' + me)) || 0; } catch (e) { seen = 0; }
    const missedNew = records.filter((r) => (r.callee === me || r.receiver === me) && codmCallKind(r) === 'missed' && codmCallTime(r) > seen).length;
    Array.prototype.forEach.call(bar.children, (chip) => {
        const active = chip.dataset.filter === codmCallFilter;
        chip.style.background = active ? '#2563eb' : '#0f172a';
        chip.style.color = '#fff';
        chip.textContent = chip.dataset.label + (chip.dataset.filter === 'missed' && missedNew ? ' (' + missedNew + ' new)' : '');
    });
    return codmCallFilter === 'all' ? records : records.filter((r) => codmCallKind(r) === codmCallFilter || (codmCallFilter === 'declined' && codmCallKind(r) === 'canceled'));
}
function codmCallBackButton(contact) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = '📞';
    b.setAttribute('aria-label', 'Call ' + (contact || 'back'));
    b.style.cssText = 'width:auto;margin:0 0 0 10px;padding:6px 10px;border-radius:8px;border:1px solid #334155;background:#0f172a;color:#fff;cursor:pointer;';
    if (!contact) { b.style.display = 'none'; return b; }
    b.addEventListener('click', async () => {
        if (typeof openChat !== 'function' || typeof startVideoCall !== 'function') return;
        await openChat(contact);
        setTimeout(() => startVideoCall(), 700);
    });
    return b;
}

// =====================================================================
// COMMUNITY VIDEOS: uploader preview + custom controls
// =====================================================================
const codmUserCache = new Map();
function codmLoadUser(name) {
    if (!name || !window.firebase || !window.firebase.firestore) return Promise.resolve(null);
    if (!codmUserCache.has(name)) {
        codmUserCache.set(name, window.firebase.firestore().collection('users').doc(name).get()
            .then((snap) => (snap.exists ? snap.data() : null)).catch(() => null));
    }
    return codmUserCache.get(name);
}
function codmUploaderRow(video, uploaderEl) {
    const name = video.uploader || '';
    const row = document.createElement('div');
    row.style.cssText = 'margin:0 0 10px;';
    const head = document.createElement('button');
    head.type = 'button';
    head.setAttribute('aria-expanded', 'false');
    head.style.cssText = 'display:flex;align-items:center;gap:8px;width:auto;margin:0;padding:0;background:none;border:0;cursor:pointer;text-align:left;';
    const avatar = document.createElement('span');
    avatar.textContent = (name || '?').charAt(0).toUpperCase();
    avatar.style.cssText = 'width:28px;height:28px;border-radius:50%;background:#2563eb;color:#fff;display:inline-flex;align-items:center;justify-content:center;font-size:13px;font-weight:700;background-size:cover;background-position:center;flex:none;';
    uploaderEl.style.margin = '0';
    head.append(avatar, uploaderEl);
    const panel = document.createElement('div');
    panel.style.cssText = 'display:none;margin-top:8px;padding:10px;background:#1e293b;border-radius:8px;font-size:12px;color:#cbd5e1;';
    row.append(head, panel);
    codmLoadUser(name).then((u) => {
        if (u && typeof u.avatarUrl === 'string' && /^https:\/\//i.test(u.avatarUrl)) {
            avatar.textContent = '';
            avatar.style.backgroundImage = 'url("' + u.avatarUrl.replace(/["\\]/g, '') + '")';
        }
    });
    head.addEventListener('click', async () => {
        const open = panel.style.display === 'none';
        panel.style.display = open ? 'block' : 'none';
        head.setAttribute('aria-expanded', String(open));
        if (!open) return;
        const u = await codmLoadUser(name);
        const status = u && u.status ? u.status : 'offline';
        panel.textContent = name + ' · ' + (status === 'dnd' ? 'do not disturb' : status === 'sleep' ? 'away' : status);
        const me = localStorage.getItem('codm_username') || '';
        if (name && name !== me && typeof openChat === 'function') {
            const msg = document.createElement('button');
            msg.type = 'button';
            msg.textContent = 'Message';
            msg.style.cssText = 'width:auto;margin:8px 0 0 10px;padding:4px 12px;border-radius:8px;border:1px solid #334155;background:#0f172a;color:#fff;font-size:12px;cursor:pointer;';
            msg.addEventListener('click', () => openChat(name));
            panel.appendChild(msg);
        }
    });
    return row;
}
function codmVideoControls(player, href, meta) {
    const bar = document.createElement('div');
    bar.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;';
    const mk = (label, aria, fn) => {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = label; b.setAttribute('aria-label', aria);
        b.style.cssText = 'width:auto;margin:0;padding:6px 10px;border-radius:8px;border:1px solid #334155;background:#0f172a;color:#fff;font-size:12px;cursor:pointer;';
        b.addEventListener('click', () => fn(b));
        bar.appendChild(b);
        return b;
    };
    mk('⏪ 10s', 'Back 10 seconds', () => { player.currentTime = Math.max(0, player.currentTime - 10); });
    mk('10s ⏩', 'Forward 10 seconds', () => { player.currentTime = Math.min(player.duration || 1e9, player.currentTime + 10); });
    const speeds = [1, 1.25, 1.5, 2, 0.75];
    mk('1×', 'Playback speed', (b) => {
        const next = speeds[(speeds.indexOf(player.playbackRate) + 1) % speeds.length];
        player.playbackRate = next;
        b.textContent = next + '×';
    });
    mk('⛶ Full screen', 'Full screen', () => {
        if (player.requestFullscreen) player.requestFullscreen().catch(() => {});
        else if (player.webkitEnterFullscreen) player.webkitEnterFullscreen();
        else if (player.webkitRequestFullscreen) player.webkitRequestFullscreen();
    });
    mk('🔗 Copy link', 'Copy video link', (b) => {
        const done = () => { b.textContent = 'Copied'; setTimeout(() => { b.textContent = '🔗 Copy link'; }, 1500); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(href).then(done, () => {});
    });
    if (meta && meta.id) {
        const label = () => (codmWLHas(meta.id) ? '✅ Saved' : '🔖 Watch later');
        const saveBtn = mk(label(), 'Save to watch later', async (btn) => { await codmWLToggle(meta, href); btn.textContent = label(); });
        saveBtn.textContent = label();
    }
    // only one video plays at a time
    player.addEventListener('play', () => {
        document.querySelectorAll('.video-card video').forEach((v) => { if (v !== player) v.pause(); });
    });
    return bar;
}

// =====================================================================
// FEATURE PACK 2: online dots, watch later, push toggles, reactions
// =====================================================================
function codmMe() { return (localStorage.getItem('codm_username') || '').trim(); }
function codmReady(test, fn, tries) {
    let n = 0;
    const id = setInterval(() => {
        n += 1;
        let ok = false;
        try { ok = test(); } catch (e) { ok = false; }
        if (ok) { clearInterval(id); try { fn(); } catch (e) { console.warn(e); } }
        else if (n > (tries || 90)) clearInterval(id);
    }, 1000);
}
function codmDb() { return window.firebase && window.firebase.firestore ? window.firebase.firestore() : null; }

// ---------- 1) online / away / do-not-disturb dots (global chat + private chat) ----------
const codmPresenceCache = new Map();
const codmDots = new Map();
const CODM_DOT = { online: ['#22c55e', 'Online'], dnd: ['#ef4444', 'Do not disturb'], away: ['#f59e0b', 'Away'], offline: ['#64748b', 'Offline'] };
function codmPresenceState(name) {
    const hit = codmPresenceCache.get(name);
    if (hit && Date.now() - hit.t < 25000) return Promise.resolve(hit.state);
    const db = codmDb();
    if (!db) return Promise.resolve('offline');
    return db.collection('users').doc(name).get().then((snap) => {
        const d = snap.exists ? snap.data() : {};
        const seen = d.lastSeen && d.lastSeen.toMillis ? d.lastSeen.toMillis() : 0;
        let state = Date.now() - seen < 35000 ? 'online' : 'offline';   // heartbeat runs every 10s
        if (state === 'online' && d.status === 'dnd') state = 'dnd';
        else if (state === 'online' && d.status === 'sleep') state = 'away';
        codmPresenceCache.set(name, { t: Date.now(), state });
        return state;
    }).catch(() => 'offline');
}
function codmPaintDot(dot, state) {
    const pair = CODM_DOT[state] || CODM_DOT.offline;
    dot.style.background = pair[0];
    dot.title = pair[1];
    dot.setAttribute('aria-label', pair[1]);
}
function codmWithPresenceDot(avatarEl, name) {
    if (!name || !avatarEl) return avatarEl;
    const wrap = document.createElement('span');
    wrap.style.cssText = 'position:relative;display:inline-flex;flex:none;align-self:flex-start;';
    const dot = document.createElement('span');
    dot.style.cssText = 'position:absolute;right:-1px;bottom:-1px;width:11px;height:11px;border-radius:50%;border:2px solid #0f172a;background:#64748b;';
    wrap.append(avatarEl, dot);
    if (!codmDots.has(name)) codmDots.set(name, new Set());
    codmDots.get(name).add(dot);
    codmPresenceState(name).then((state) => codmPaintDot(dot, state));
    return wrap;
}
setInterval(() => {
    if (document.hidden) return;
    codmDots.forEach((set, name) => {
        set.forEach((d) => { if (!d.isConnected) set.delete(d); });
        if (!set.size) { codmDots.delete(name); return; }
        codmPresenceState(name).then((state) => set.forEach((d) => codmPaintDot(d, state)));
    });
}, 30000);

// ---------- 2) watch later (saved on the profile, so it follows the account) ----------
function codmWLKey() { return 'codm_watchlater_' + codmMe(); }
function codmWLLoad() { try { return JSON.parse(localStorage.getItem(codmWLKey()) || '{}') || {}; } catch (e) { return {}; } }
function codmWLStore(list) { try { localStorage.setItem(codmWLKey(), JSON.stringify(list)); } catch (e) { /* ignore */ } }
function codmWLHas(id) { return !!codmWLLoad()[id]; }
function codmWLUpdateBadge() {
    const b = document.getElementById('codmWLBtn');
    if (b) b.textContent = '🔖 Watch later (' + Object.keys(codmWLLoad()).length + ')';
}
async function codmWLToggle(meta, href) {
    const me = codmMe();
    const db = codmDb();
    const list = codmWLLoad();
    const FV = window.firebase.firestore.FieldValue;
    if (list[meta.id]) {
        delete list[meta.id];
        codmWLStore(list);
        if (db && me) db.collection('users').doc(me).update({ ['watchLater.' + meta.id]: FV.delete() }).catch(() => {});
    } else {
        if (Object.keys(list).length >= 100) { showWelcomeToast('Watch later is full (100 videos).'); return; }
        const item = { id: meta.id, title: String(meta.title || 'Video').slice(0, 120), uploader: String(meta.uploader || '').slice(0, 40), url: href, savedAt: Date.now() };
        list[meta.id] = item;
        codmWLStore(list);
        if (db && me) db.collection('users').doc(me).set({ watchLater: { [meta.id]: item } }, { merge: true }).catch(() => {});
    }
    codmWLUpdateBadge();
}
async function codmWLSync() {
    const db = codmDb(), me = codmMe();
    if (!db || !me) return;
    try {
        const snap = await db.collection('users').doc(me).get();
        const remote = (snap.exists && snap.data().watchLater) || {};
        const local = codmWLLoad();
        const merged = Object.assign({}, local, remote);
        codmWLStore(merged);
        const missing = {};
        Object.keys(local).forEach((id) => { if (!remote[id]) missing[id] = local[id]; });
        if (Object.keys(missing).length) await db.collection('users').doc(me).set({ watchLater: missing }, { merge: true });
        codmWLUpdateBadge();
    } catch (e) { console.warn('Watch later sync failed:', e); }
}
function codmWLOpenPanel() {
    if (document.getElementById('codmWLPanel')) return;
    const back = document.createElement('div');
    back.id = 'codmWLPanel';
    back.style.cssText = 'position:fixed;inset:0;z-index:10000;background:rgba(2,6,23,.94);overflow:auto;padding:16px;';
    const box = document.createElement('div');
    box.style.cssText = 'max-width:560px;margin:0 auto;color:#f8fafc;';
    const head = document.createElement('div');
    head.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;';
    const h = document.createElement('h4');
    h.textContent = '🔖 Watch later';
    h.style.margin = '0';
    const close = document.createElement('button');
    close.type = 'button'; close.textContent = '✕ Close';
    close.style.cssText = 'width:auto;margin:0;padding:6px 12px;border-radius:8px;border:1px solid #334155;background:#0f172a;color:#fff;cursor:pointer;';
    const onKey = (e) => { if (e.key === 'Escape') shut(); };
    const shut = () => { back.remove(); document.removeEventListener('keydown', onKey); };
    close.addEventListener('click', shut);
    document.addEventListener('keydown', onKey);
    head.append(h, close);
    const stage = document.createElement('div');
    stage.style.marginBottom = '12px';
    const listEl = document.createElement('div');
    const btnCss = 'width:auto;margin:0 0 0 8px;padding:6px 10px;border-radius:8px;border:1px solid #334155;background:#0f172a;color:#fff;font-size:12px;cursor:pointer;';
    const render = () => {
        listEl.replaceChildren();
        const items = Object.values(codmWLLoad()).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
        if (!items.length) {
            const p = document.createElement('p');
            p.textContent = 'Nothing saved yet. Tap “Watch later” under any shared video.';
            p.style.color = '#94a3b8';
            listEl.appendChild(p);
            return;
        }
        items.forEach((item) => {
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px;margin-bottom:8px;background:#1e293b;border-radius:8px;';
            const info = document.createElement('div');
            info.style.minWidth = '0';
            const title = document.createElement('strong');
            title.textContent = item.title || 'Video';
            title.style.cssText = 'display:block;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
            const by = document.createElement('small');
            by.textContent = item.uploader ? 'Shared by ' + item.uploader : '';
            by.style.color = '#94a3b8';
            info.append(title, by);
            const actions = document.createElement('div');
            actions.style.flex = 'none';
            const play = document.createElement('button');
            play.type = 'button'; play.textContent = '▶ Play'; play.style.cssText = btnCss;
            play.addEventListener('click', () => {
                try {
                    const u = new URL(item.url);
                    if (u.protocol !== 'https:' && u.protocol !== 'http:') return;
                    const v = document.createElement('video');
                    v.controls = true; v.autoplay = true; v.playsInline = true; v.src = u.href;
                    v.style.cssText = 'width:100%;max-height:60vh;border-radius:8px;background:#000;';
                    stage.replaceChildren(v);
                    stage.scrollIntoView({ block: 'nearest' });
                } catch (e) { /* bad url */ }
            });
            const rm = document.createElement('button');
            rm.type = 'button'; rm.textContent = 'Remove'; rm.style.cssText = btnCss;
            rm.addEventListener('click', async () => { await codmWLToggle({ id: item.id }, item.url); render(); });
            actions.append(play, rm);
            row.append(info, actions);
            listEl.appendChild(row);
        });
    };
    render();
    box.append(head, stage, listEl);
    back.appendChild(box);
    document.body.appendChild(back);
}
function codmInjectWatchLater() {
    const section = document.getElementById('videosSection');
    if (!section || document.getElementById('codmWLBtn')) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.id = 'codmWLBtn';
    b.style.cssText = 'width:auto;margin:0 0 12px;padding:8px 14px;border-radius:8px;border:1px solid #334155;background:#0f172a;color:#fff;font-size:13px;cursor:pointer;';
    b.addEventListener('click', codmWLOpenPanel);
    section.prepend(b);
    codmWLUpdateBadge();
}

// ---------- 3) push notification switches (settings) ----------
function codmPushPrefs() {
    try {
        const p = JSON.parse(localStorage.getItem('codm_push_prefs_' + codmMe()) || '{}') || {};
        return { messages: p.messages !== false, calls: p.calls !== false };
    } catch (e) { return { messages: true, calls: true }; }
}
function codmPushPref(key) { return codmPushPrefs()[key]; }
async function codmSetPushPref(key, value) {
    const prefs = codmPushPrefs();
    prefs[key] = !!value;
    try { localStorage.setItem('codm_push_prefs_' + codmMe(), JSON.stringify(prefs)); } catch (e) { /* ignore */ }
    const db = codmDb(), me = codmMe();
    if (db && me) {
        try { await db.collection('users').doc(me).set({ pushPrefs: prefs }, { merge: true }); }
        catch (e) { console.warn('Could not save notification settings:', e); }
    }
}
function codmRefreshPushCard() {
    const prefs = codmPushPrefs();
    ['messages', 'calls'].forEach((key) => {
        const box = document.getElementById('codmPush_' + key);
        if (box) box.checked = prefs[key];
    });
}
async function codmPushSync() {
    const db = codmDb(), me = codmMe();
    if (!db || !me) return;
    try {
        const snap = await db.collection('users').doc(me).get();
        const remote = snap.exists ? snap.data().pushPrefs : null;
        if (remote && typeof remote === 'object') {
            localStorage.setItem('codm_push_prefs_' + me, JSON.stringify({ messages: remote.messages !== false, calls: remote.calls !== false }));
        }
        codmRefreshPushCard();
    } catch (e) { /* ignore */ }
}
function codmInjectPushCard() {
    const section = document.getElementById('settingsSection');
    if (!section || document.getElementById('codmPushCard')) return;
    const card = document.createElement('div');
    card.id = 'codmPushCard';
    card.style.cssText = 'margin:16px 0;padding:14px;background:#1a1c20;border-radius:6px;border:1px solid #2a2d32;';
    const h = document.createElement('div');
    h.textContent = '🔔 Push notifications';
    h.style.cssText = 'color:#ff4655;font-size:13px;font-weight:bold;margin-bottom:8px;';
    card.appendChild(h);
    [['messages', 'Direct messages'], ['calls', 'Incoming video calls']].forEach((pair) => {
        const row = document.createElement('div');
        row.className = 'setting-item';
        const label = document.createElement('span');
        label.textContent = pair[1];
        const sw = document.createElement('label');
        sw.className = 'switch';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.id = 'codmPush_' + pair[0];
        input.checked = codmPushPref(pair[0]);
        input.addEventListener('change', () => codmSetPushPref(pair[0], input.checked));
        const slider = document.createElement('span');
        slider.className = 'slider';
        sw.append(input, slider);
        row.append(label, sw);
        card.appendChild(row);
    });
    const note = document.createElement('small');
    note.textContent = 'Turning calls off means your phone will not ring when the app is closed or locked.';
    note.style.cssText = 'color:#94a3b8;display:block;margin-top:6px;';
    card.appendChild(note);
    const del = section.querySelector('button[onclick^="handleDeleteAccount"]');
    if (del) section.insertBefore(card, del); else section.appendChild(card);
}
function codmNotifyMessagePush(room, messageId, to) {
    try {
        if (!codmAuthEnabled() || !room || !messageId || !to) return;
        fetch(CALL_PUSH_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ kind: 'message', chatId: room, messageId, to }),
            keepalive: true
        }).catch(() => {});
    } catch (e) { /* ignore */ }
}

// ---------- 4) emoji reactions (global chat + private chats) ----------
const CODM_REACTIONS = ['👍', '❤️', '🔥', '😂', '😮'];
function codmAttachReactions(host, ref, data) {
    if (!host || !ref || !window.firebase || !window.firebase.firestore) return;
    const me = codmMe();
    const reactions = data && data.reactions && typeof data.reactions === 'object' ? data.reactions : {};
    const FS = window.firebase.firestore;
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;align-items:center;';
    const chipCss = 'width:auto;margin:0;padding:2px 8px;border-radius:99px;font-size:12px;line-height:1.5;cursor:pointer;color:#fff;';
    const toggle = (emoji) => {
        const mine = Array.isArray(reactions[emoji]) && reactions[emoji].includes(me);
        ref.update(new FS.FieldPath('reactions', emoji), mine ? FS.FieldValue.arrayRemove(me) : FS.FieldValue.arrayUnion(me))
            .catch((e) => console.warn('Reaction failed:', e));
    };
    CODM_REACTIONS.forEach((emoji) => {
        const users = reactions[emoji];
        if (!Array.isArray(users) || !users.length) return;
        const chip = document.createElement('button');
        chip.type = 'button';
        const mine = users.includes(me);
        chip.textContent = emoji + ' ' + users.length;
        chip.title = users.slice(0, 10).join(', ');
        chip.style.cssText = chipCss + 'border:1px solid ' + (mine ? '#ffd166' : 'rgba(255,255,255,.25)') + ';background:' + (mine ? 'rgba(255,209,102,.25)' : 'rgba(0,0,0,.25)') + ';';
        chip.addEventListener('click', () => toggle(emoji));
        row.appendChild(chip);
    });
    const add = document.createElement('button');
    add.type = 'button';
    add.textContent = '☺ +';
    add.setAttribute('aria-label', 'Add reaction');
    add.style.cssText = chipCss + 'border:1px dashed rgba(255,255,255,.3);background:transparent;opacity:.7;';
    add.addEventListener('click', () => {
        add.remove();
        CODM_REACTIONS.forEach((emoji) => {
            const pick = document.createElement('button');
            pick.type = 'button';
            pick.textContent = emoji;
            pick.setAttribute('aria-label', 'React ' + emoji);
            pick.style.cssText = chipCss + 'border:1px solid rgba(255,255,255,.25);background:rgba(0,0,0,.35);font-size:15px;';
            pick.addEventListener('click', () => toggle(emoji));
            row.appendChild(pick);
        });
    });
    row.appendChild(add);
    host.appendChild(row);
}

// ---------- start-up wiring ----------
codmReady(() => document.getElementById('videosSection'), codmInjectWatchLater);
codmReady(() => document.getElementById('settingsSection'), codmInjectPushCard);
let codmSyncedFor = '';
setInterval(() => {
    const me = codmMe();
    if (me && me !== codmSyncedFor && codmDb()) {
        codmSyncedFor = me;
        codmWLSync();
        codmPushSync();
        codmWLUpdateBadge();
        codmRefreshPushCard();
    }
}, 4000);

// =====================================================================
// CALL PUSH (Cloudflare Worker). Paste YOUR worker URL below.
// =====================================================================
const CALL_PUSH_URL = 'https://officialcodmcinemacallserver.officialcodmmemev2.workers.dev/';

function notifyCallPush(callId, kind) {
    try {
        if (!callId || !CALL_PUSH_URL || CALL_PUSH_URL.includes('YOUR-WORKER')) return;
        fetch(CALL_PUSH_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ kind, callId }),
            keepalive: true
        }).catch((error) => console.warn('Call push request failed:', error));
    } catch (error) {
        console.warn('Call push request failed:', error);
    }
}

// =====================================================================
// LOCK-SCREEN / KILLED-APP INCOMING CALLS (Android only)
// Needs the native "CodmCall" Capacitor plugin (see android/ folder)
// and the Cloudflare Worker (worker/ folder) that sends the FCM push when a call is created.
// =====================================================================
(function () {
    'use strict';

    const cap = window.Capacitor;
    if (!(cap && typeof cap.getPlatform === 'function' && cap.getPlatform() === 'android' &&
          typeof cap.registerPlugin === 'function')) return;

    let CodmCall = null;
    try { CodmCall = cap.registerPlugin('CodmCall'); } catch (e) { return; }
    if (!CodmCall) return;

    let lastKey = '';

    function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

    // The app is ready when the user is logged in and the incoming-call listener is running.
    async function waitUntilReady(maxMs) {
        const end = Date.now() + (maxMs || 25000);
        while (Date.now() < end) {
            const loggedIn = !!localStorage.getItem('codm_username');
            if (loggedIn && window.firebase && window.firebase.firestore && incomingVideoCallUnsubscribe) return true;
            await sleep(300);
        }
        return false;
    }

    async function handleCallAction(info) {
        if (!info || !info.callId) return;
        const key = info.callId + ':' + info.action + ':' + info.ts;
        if (key === lastKey) return;
        lastKey = key;
        try { await CodmCall.clearPendingCall(); } catch (e) { /* ignore */ }

        // "open" = user tapped the notification body -> the Firestore listener shows your normal banner.
        if (info.action !== 'accept') return;

        const ready = await waitUntilReady();
        if (!ready) return;

        try {
            const ref = window.firebase.firestore().collection('calls').doc(info.callId);
            const snap = await ref.get();
            if (!snap.exists || snap.data().status !== 'ringing') {
                if (typeof showWelcomeToast === 'function') showWelcomeToast('The call already ended.');
                return;
            }
            incomingCallRef = ref;
            await handleAcceptCall();   // starts camera + joinCall(), exactly like tapping Accept
        } catch (error) {
            console.error('Could not accept call from notification:', error);
        }
    }

    // App was running / in background when the user tapped the notification
    CodmCall.addListener('callAction', handleCallAction);

    // App was killed and was launched by the notification
    CodmCall.getPendingCall().then((res) => { if (res && res.callId) handleCallAction(res); }).catch(() => {});

    // One-time guided setup. On Xiaomi / Redmi (MIUI 12) these settings decide whether a locked
    // or closed phone rings. After each settings screen the next step appears when the user returns.
    let setupSteps = [];
    let waitingForReturn = false;

    async function nextSetupStep() {
        const step = setupSteps.shift();
        if (!step) return;
        if (confirm(step.text)) {
            waitingForReturn = true;
            try { await step.open(); } catch (e) { waitingForReturn = false; nextSetupStep(); }
        } else {
            nextSetupStep();
        }
    }
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && waitingForReturn) {
            waitingForReturn = false;
            setTimeout(nextSetupStep, 600);
        }
    });

    async function runCallSetup(force) {
        let done = false;
        try { done = localStorage.getItem('codm_call_setup_v2') === '1'; } catch (e) { /* ignore */ }
        if (done && !force) return;
        try { localStorage.setItem('codm_call_setup_v2', '1'); } catch (e) { /* ignore */ }

        setupSteps = [];
        try {
            const fs = await CodmCall.canUseFullScreenIntent();
            if (fs && fs.value === false) {
                setupSteps.push({ text: 'Allow "Full screen notifications" so calls can ring on the lock screen.', open: () => CodmCall.openFullScreenIntentSettings() });
            }
            const m = await CodmCall.isMiui();
            if (m && m.value) {
                setupSteps.push({ text: 'Step 1 of 4 (Xiaomi): turn ON Autostart for this app, so calls can wake it when it is closed.', open: () => CodmCall.openMiuiAutostart() });
                setupSteps.push({ text: 'Step 2 of 4: open "Other permissions" and allow BOTH "Display pop-up windows while running in the background" and "Show on lock screen".', open: () => CodmCall.openMiuiPermissions() });
                setupSteps.push({ text: 'Step 3 of 4: set Battery saver to "No restrictions" for this app.', open: () => CodmCall.openMiuiBattery() });
                setupSteps.push({ text: 'Step 4 of 4: in "Incoming calls" turn ON Floating notifications and Lock screen, and set importance to Urgent.', open: () => CodmCall.openChannelSettings() });
            } else {
                setupSteps.push({ text: 'Open app settings to check notification and lock-screen permissions?', open: () => CodmCall.openAppSettings() });
            }
        } catch (e) { return; }
        nextSetupStep();
    }

    (async function askPermissionsOnce() {
        if (!(await waitUntilReady(60000))) return;
        runCallSetup(false);
    })();

    // Handy for a settings button:  window.CodmCallSetup.openAppSettings()
    window.CodmCallSetup = {
        runSetup: () => runCallSetup(true),   // wire this to a Settings button: onclick="CodmCallSetup.runSetup()"
        openAppSettings: () => CodmCall.openAppSettings(),
        openFullScreenSettings: () => CodmCall.openFullScreenIntentSettings(),
        stopRinging: () => CodmCall.cancelRinging()
    };
})();

// =====================================================================
// PROFILE BANNERS, SEASONAL FRAMES & BADGES
// Paste at the END of script.js (same file, after everything else).
// Data is saved on users/{username}:
//   profileBanner, profileFrame  -> what the user picked
//   badges                       -> badge ids earned or granted
//   claimed                      -> items unlocked for good ("banner:winter")
// =====================================================================
(function () {
    'use strict';

    // ---------- Catalog (edit freely: names, colors, rules, dates) ----------
    // req types: free | posts (n) | likes (n) | season (from/to as [month, day]) | badge (id)
    const BANNERS = [
        { id: 'default', name: 'Classic Red',   css: 'linear-gradient(135deg,#7f1d1d,#ff4655)', accent: '#ff4655', req: { type: 'free' } },
        { id: 'neon',    name: 'Neon Grid',     css: 'linear-gradient(135deg,#0ea5e9,#8b5cf6,#ec4899)', accent: '#8b5cf6', req: { type: 'free' } },
        { id: 'sunset',  name: 'Sunset Lobby',  css: 'linear-gradient(135deg,#f97316,#ec4899)', accent: '#f97316', req: { type: 'posts', n: 1 } },
        { id: 'ranked',  name: 'Ranked Gold',   css: 'linear-gradient(135deg,#78350f,#f59e0b,#fde68a)', accent: '#f59e0b', req: { type: 'posts', n: 5 } },
        { id: 'legend',  name: 'Legendary',     css: 'linear-gradient(135deg,#111827,#7c3aed,#f43f5e)', accent: '#a855f7', req: { type: 'likes', n: 25 } },
        { id: 'winter',  name: 'Winter Frost',  css: 'linear-gradient(135deg,#0c4a6e,#38bdf8,#e0f2fe)', accent: '#38bdf8', req: { type: 'season', from: [11, 15], to: [2, 15] } },
        { id: 'spooky',  name: 'Spooky Night',  css: 'linear-gradient(135deg,#1c1917,#7c2d12,#f97316)', accent: '#f97316', req: { type: 'season', from: [10, 1], to: [11, 7] } },
        { id: 'summer',  name: 'Summer Heat',   css: 'linear-gradient(135deg,#f59e0b,#ef4444,#ec4899)', accent: '#ef4444', req: { type: 'season', from: [6, 1], to: [8, 31] } },
        { id: 'staff',   name: 'Staff Gold',    css: 'linear-gradient(135deg,#422006,#facc15,#fffbeb)', accent: '#facc15', req: { type: 'badge', id: 'admin' } }
    ];
    const FRAMES = [
        { id: 'none',   name: 'Classic',      ring: null, glow: '', req: { type: 'free' } },
        { id: 'neon',   name: 'Neon Ring',    ring: 'linear-gradient(135deg,#22d3ee,#a855f7)', glow: '#a855f7', req: { type: 'free' } },
        { id: 'ember',  name: 'Ember',        ring: 'linear-gradient(135deg,#ef4444,#f59e0b)', glow: '#ef4444', req: { type: 'posts', n: 3 } },
        { id: 'gold',   name: 'Gold Crown',   ring: 'linear-gradient(135deg,#f59e0b,#fde68a,#f59e0b)', glow: '#f59e0b', req: { type: 'likes', n: 10 } },
        { id: 'rainbow', name: 'Prismatic',   ring: 'conic-gradient(#ef4444,#f59e0b,#22c55e,#38bdf8,#a855f7,#ef4444)', glow: '#a855f7', req: { type: 'likes', n: 50 } },
        { id: 'winter', name: 'Frostbite',    ring: 'linear-gradient(135deg,#e0f2fe,#38bdf8,#ffffff)', glow: '#38bdf8', req: { type: 'season', from: [11, 15], to: [2, 15] } },
        { id: 'spooky', name: 'Haunted',      ring: 'linear-gradient(135deg,#f97316,#6d28d9)', glow: '#f97316', req: { type: 'season', from: [10, 1], to: [11, 7] } },
        { id: 'summer', name: 'Sunburst',     ring: 'linear-gradient(135deg,#facc15,#f97316,#ec4899)', glow: '#f97316', req: { type: 'season', from: [6, 1], to: [8, 31] } }
    ];
    // auto: earned by stats. Without auto, only an admin can grant it.
    const BADGES = [
        { id: 'admin',     icon: '🛡️', name: 'Admin',          desc: 'The developer and admin.' },
        { id: 'first_clip', icon: '🎬', name: 'First Clip',     desc: 'Post your first video.',       auto: (s) => s.posts >= 1 },
        { id: 'creator',   icon: '🔥', name: 'Creator',         desc: 'Post 5 videos.',               auto: (s) => s.posts >= 5 },
        { id: 'fan_fav',   icon: '⭐', name: 'Fan Favorite',    desc: 'Get 25 likes in total.',       auto: (s) => s.likes >= 25 },
        { id: 'beta',      icon: '🧪', name: 'Beta Tester',     desc: 'Granted by an admin.' },
        { id: 'founder',   icon: '🌱', name: 'Early Member',    desc: 'Granted by an admin.' },
        { id: 'champion',  icon: '🏆', name: 'Event Champion',  desc: 'Granted by an admin.' }
    ];

    const DEFAULT_FRAME_CSS = { border: '2px solid #ff4655', background: '#0f172a', boxShadow: '' };

    // ---------- Helpers ----------
    function getDb() {
        if (typeof adminDb === 'function') return adminDb();
        return window.firebase && window.firebase.firestore ? window.firebase.firestore() : null;
    }
    function me() { return (localStorage.getItem('codm_username') || '').trim(); }
    function toast(message) {
        if (typeof showWelcomeToast === 'function') showWelcomeToast(message);
        else alert(message);
    }
    function el(tag, css, text) {
        const node = document.createElement(tag);
        if (css) node.style.cssText = css;
        if (text !== undefined) node.textContent = text;
        return node;
    }
    function monthDay(date) { return (date.getMonth() + 1) * 100 + date.getDate(); }
    function inSeason(from, to) {
        const today = monthDay(new Date());
        const start = from[0] * 100 + from[1];
        const end = to[0] * 100 + to[1];
        return start <= end ? today >= start && today <= end : today >= start || today <= end;
    }
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    function reqText(req) {
        if (req.type === 'free') return 'Free';
        if (req.type === 'posts') return 'Post ' + req.n + ' video' + (req.n === 1 ? '' : 's');
        if (req.type === 'likes') return 'Get ' + req.n + ' likes';
        if (req.type === 'badge') return 'Badge: ' + ((BADGES.find((b) => b.id === req.id) || {}).name || req.id);
        if (req.type === 'season') {
            return 'Seasonal: ' + MONTHS[req.from[0] - 1] + ' ' + req.from[1] + ' - ' + MONTHS[req.to[0] - 1] + ' ' + req.to[1];
        }
        return '';
    }

    // ---------- State ----------
    let myData = {};
    let stats = { posts: 0, likes: 0 };
    let pending = { banner: 'default', frame: 'none' };
    let pendingTouched = false;
    let watchedName = '';
    let unsubscribe = null;

    function badgeSet(userId, data) {
        const set = new Set(Array.isArray(data && data.badges) ? data.badges : []);
        if (userId && typeof ADMIN_NAME === 'string' && userId.toUpperCase() === ADMIN_NAME) set.add('admin');
        return set;
    }
    function meets(req, ctx) {
        if (req.type === 'free') return true;
        if (req.type === 'posts') return ctx.stats.posts >= req.n;
        if (req.type === 'likes') return ctx.stats.likes >= req.n;
        if (req.type === 'season') return inSeason(req.from, req.to);
        if (req.type === 'badge') return ctx.badges.has(req.id);
        return false;
    }
    function myCtx() { return { stats, badges: badgeSet(me(), myData) }; }
    function isUnlocked(kind, item) {
        const claimed = Array.isArray(myData.claimed) ? myData.claimed : [];
        return meets(item.req, myCtx()) || claimed.includes(kind + ':' + item.id);
    }
    function bannerOf(data) { return BANNERS.find((b) => b.id === (data && data.profileBanner)) || BANNERS[0]; }
    function frameOf(data) { return FRAMES.find((f) => f.id === (data && data.profileFrame)) || FRAMES[0]; }

    // ---------- Applying looks ----------
    function applyFrame(box, frame) {
        if (!box) return;
        if (!frame || !frame.ring) {
            box.style.border = DEFAULT_FRAME_CSS.border;
            box.style.background = DEFAULT_FRAME_CSS.background;
            box.style.boxShadow = DEFAULT_FRAME_CSS.boxShadow;
            return;
        }
        box.style.border = '4px solid transparent';
        box.style.background = 'linear-gradient(#0f172a,#0f172a) padding-box, ' + frame.ring + ' border-box';
        box.style.boxShadow = '0 0 14px ' + frame.glow + '99';
    }

    // ---------- Profile page UI ----------
    function ensureProfileDom() {
        const avatarBox = document.getElementById('profileAvatarContainer');
        if (!avatarBox || !avatarBox.parentElement) return false;
        const headerRow = avatarBox.parentElement;

        if (!document.getElementById('codmProfileBanner')) {
            const banner = el('div', 'height:84px; border-radius:12px; margin-bottom:12px; border:1px solid #334155;');
            banner.id = 'codmProfileBanner';
            headerRow.parentElement.insertBefore(banner, headerRow);
        }
        if (!document.getElementById('codmProfileBadges')) {
            const row = el('div', 'display:flex; flex-wrap:wrap; gap:6px; margin-top:6px;');
            row.id = 'codmProfileBadges';
            const nameSpan = document.getElementById('profileUsername');
            if (nameSpan && nameSpan.parentElement) nameSpan.parentElement.appendChild(row);
        }
        if (!document.getElementById('codmCustomizeCard')) {
            const card = el('div', 'background:#0f172a; padding:15px; border-radius:10px; border:1px solid #334155; margin-top:10px;');
            card.id = 'codmCustomizeCard';
            headerRow.insertAdjacentElement('afterend', card);
        }
        return true;
    }

    function chip(icon, label, earned, title) {
        const c = el('span', 'display:inline-flex; align-items:center; gap:4px; padding:3px 8px; border-radius:999px; font-size:12px; font-weight:bold; background:' + (earned ? '#1e293b' : '#0b1220') + '; color:' + (earned ? '#f8fafc' : '#475569') + '; border:1px solid ' + (earned ? '#475569' : '#1e293b') + ';');
        c.textContent = (earned ? icon : '🔒') + ' ' + label;
        if (title) c.title = title;
        return c;
    }

    function renderProfile() {
        if (!ensureProfileDom()) return;
        const name = me();
        const earned = badgeSet(name, myData);

        // Live preview of the picked (or saved) look
        const bannerItem = BANNERS.find((b) => b.id === pending.banner) || BANNERS[0];
        const frameItem = FRAMES.find((f) => f.id === pending.frame) || FRAMES[0];
        document.getElementById('codmProfileBanner').style.background = bannerItem.css;
        applyFrame(document.getElementById('profileAvatarContainer'), frameItem);

        // Badges under the username
        const badgeRow = document.getElementById('codmProfileBadges');
        badgeRow.replaceChildren();
        BADGES.filter((b) => earned.has(b.id)).forEach((b) => badgeRow.appendChild(chip(b.icon, b.name, true, b.desc)));

        // Customize card
        const card = document.getElementById('codmCustomizeCard');
        card.replaceChildren();
        card.appendChild(el('div', 'font-size:14px; font-weight:bold; color:#f8fafc; margin-bottom:10px;', '🎨 Customize profile'));

        function picker(title, kind, items, key) {
            card.appendChild(el('div', 'font-size:12px; color:#94a3b8; margin:8px 0 6px;', title));
            const grid = el('div', 'display:grid; grid-template-columns:repeat(auto-fill,minmax(104px,1fr)); gap:8px;');
            items.forEach((item) => {
                const unlocked = isUnlocked(kind, item);
                const selected = pending[key] === item.id;
                const btn = el('button', 'text-align:left; padding:6px; border-radius:8px; cursor:pointer; background:#1e293b; color:#f8fafc; border:2px solid ' + (selected ? '#38bdf8' : '#334155') + '; opacity:' + (unlocked ? '1' : '.55') + ';');
                btn.type = 'button';
                const swatch = el('div', 'height:30px; border-radius:6px; margin-bottom:5px;');
                if (kind === 'banner') swatch.style.background = item.css;
                else if (item.ring) { swatch.style.cssText += 'width:30px; border-radius:50%; border:4px solid transparent; background:linear-gradient(#0f172a,#0f172a) padding-box, ' + item.ring + ' border-box;'; }
                else swatch.style.cssText += 'width:30px; border-radius:50%; border:2px solid #ff4655; background:#0f172a;';
                btn.appendChild(swatch);
                btn.appendChild(el('div', 'font-size:11px; font-weight:bold;', (unlocked ? '' : '🔒 ') + item.name));
                btn.appendChild(el('div', 'font-size:10px; color:#94a3b8;', unlocked ? (selected ? 'Selected' : 'Unlocked') : reqText(item.req)));
                btn.addEventListener('click', () => {
                    if (!unlocked) { toast('🔒 ' + item.name + ': ' + reqText(item.req)); return; }
                    pending[key] = item.id;
                    pendingTouched = true;
                    renderProfile();
                });
                grid.appendChild(btn);
            });
            card.appendChild(grid);
        }
        picker('Profile banner', 'banner', BANNERS, 'banner');
        picker('Avatar frame', 'frame', FRAMES, 'frame');

        card.appendChild(el('div', 'font-size:12px; color:#94a3b8; margin:12px 0 6px;', 'Badges (' + BADGES.filter((b) => earned.has(b.id)).length + '/' + BADGES.length + ')'));
        const badgeList = el('div', 'display:flex; flex-wrap:wrap; gap:6px;');
        BADGES.forEach((b) => badgeList.appendChild(chip(b.icon, b.name, earned.has(b.id), b.desc)));
        card.appendChild(badgeList);

        const save = el('button', 'margin-top:14px; width:100%; padding:10px; border:none; border-radius:8px; background:#22c55e; color:#fff; font-weight:bold; cursor:pointer;', 'Save look');
        save.type = 'button';
        save.addEventListener('click', saveLook);
        card.appendChild(save);

        if (typeof isAdminUser === 'function' && isAdminUser()) renderAdminGrant(card);
    }

    function renderAdminGrant(card) {
        const box = el('div', 'margin-top:14px; padding-top:12px; border-top:1px solid #334155;');
        box.appendChild(el('div', 'font-size:12px; color:#facc15; font-weight:bold; margin-bottom:6px;', '🛡️ Admin: grant or remove a badge'));
        const css = 'width:100%; box-sizing:border-box; padding:8px; margin-bottom:6px; border-radius:6px; border:1px solid #475569; background:#1e293b; color:#f8fafc;';
        const user = el('input', css);
        user.placeholder = 'Exact username';
        const select = el('select', css);
        BADGES.filter((b) => !b.auto && b.id !== 'admin').forEach((b) => {
            const o = document.createElement('option');
            o.value = b.id;
            o.textContent = b.icon + ' ' + b.name;
            select.appendChild(o);
        });
        const row = el('div', 'display:flex; gap:6px;');
        const give = el('button', 'flex:1; padding:8px; border:none; border-radius:6px; background:#22c55e; color:#fff; font-weight:bold; cursor:pointer;', 'Grant');
        const take = el('button', 'flex:1; padding:8px; border:none; border-radius:6px; background:#ef4444; color:#fff; font-weight:bold; cursor:pointer;', 'Remove');
        give.type = take.type = 'button';
        give.addEventListener('click', () => changeBadge(user.value.trim(), select.value, true));
        take.addEventListener('click', () => changeBadge(user.value.trim(), select.value, false));
        row.append(give, take);
        box.append(user, select, row);
        card.appendChild(box);
    }

    async function changeBadge(target, badgeId, add) {
        if (!(typeof isAdminUser === 'function' && isAdminUser())) { alert('Admin only.'); return; }
        const db = getDb();
        if (!db || !target) { alert('Enter a username.'); return; }
        try {
            const ref = db.collection('users').doc(target);
            const snap = await ref.get();
            if (!snap.exists) { alert('No user named "' + target + '" was found.'); return; }
            const op = window.firebase.firestore.FieldValue;
            await ref.set({ badges: add ? op.arrayUnion(badgeId) : op.arrayRemove(badgeId) }, { merge: true });
            toast((add ? 'Granted to ' : 'Removed from ') + target + '.');
        } catch (error) {
            console.error('Badge change failed:', error);
            alert('Could not change the badge: ' + (error.code || error.message));
        }
    }

    async function saveLook() {
        const db = getDb();
        const name = me();
        if (!db || !name) return;
        const banner = BANNERS.find((b) => b.id === pending.banner);
        const frame = FRAMES.find((f) => f.id === pending.frame);
        if (!banner || !frame || !isUnlocked('banner', banner) || !isUnlocked('frame', frame)) {
            toast('Pick items you have unlocked.');
            return;
        }
        const update = { profileBanner: banner.id, profileFrame: frame.id };
        const claim = [];
        if (meets(banner.req, myCtx())) claim.push('banner:' + banner.id);
        if (meets(frame.req, myCtx())) claim.push('frame:' + frame.id);
        if (claim.length) update.claimed = window.firebase.firestore.FieldValue.arrayUnion(...claim);
        try {
            await db.collection('users').doc(name).set(update, { merge: true });
            pendingTouched = false;
            toast('Profile look saved.');
        } catch (error) {
            console.error('Save look failed:', error);
            alert('Could not save: ' + (error.code || error.message));
        }
    }

    // ---------- Stats and automatic badges ----------
    async function refreshStats() {
        const db = getDb();
        const name = me();
        if (!db || !name || window.__codmOffline) return;
        try {
            const snap = await db.collection('posts').where('user', '==', name).get();
            let posts = 0;
            let likes = 0;
            snap.forEach((doc) => {
                const data = doc.data();
                if (data.reviewStatus === 'termination_review') return;
                posts += 1;
                likes += Array.isArray(data.likes) ? data.likes.length : 0;
            });
            stats = { posts, likes };

            const have = badgeSet(name, myData);
            const missing = BADGES.filter((b) => b.auto && b.auto(stats) && !have.has(b.id)).map((b) => b.id);
            if (missing.length) {
                await db.collection('users').doc(name).set(
                    { badges: window.firebase.firestore.FieldValue.arrayUnion(...missing) }, { merge: true });
            }
            renderProfile();
        } catch (error) {
            console.error('Could not refresh profile stats:', error);
        }
    }

    // ---------- Watch my own user document ----------
    function watchMe() {
        const name = me();
        if (name === watchedName) return;
        if (unsubscribe) { unsubscribe(); unsubscribe = null; }
        watchedName = name;
        myData = {};
        stats = { posts: 0, likes: 0 };
        pendingTouched = false;
        const db = getDb();
        if (!name || !db) return;
        unsubscribe = db.collection('users').doc(name).onSnapshot((snap) => {
            myData = snap.exists ? snap.data() : {};
            if (!pendingTouched) {
                pending = { banner: bannerOf(myData).id, frame: frameOf(myData).id };
            }
            renderProfile();
        }, (error) => console.error('Profile listener error:', error));
        refreshStats();
    }

    // ---------- Show badges and banner colors in the video feed ----------
    function userDataFor(name) {
        if (name === me()) return Object.assign({ id: name }, myData);
        return (typeof registeredUsers !== 'undefined' && registeredUsers.find((u) => u.id === name)) || null;
    }
    let feedObserver = null;
    function decorateFeed() {
        const feed = document.getElementById('globalVideoFeed');
        if (!feed) return;
        if (feedObserver) feedObserver.disconnect();
        feed.querySelectorAll('.post-card').forEach((card) => {
            const authorSpan = card.querySelector('span');
            if (!authorSpan) return;
            if (!authorSpan.dataset.codmName) authorSpan.dataset.codmName = authorSpan.textContent.trim();
            const name = authorSpan.dataset.codmName;
            const data = userDataFor(name);

            authorSpan.querySelectorAll('.codm-badges').forEach((n) => n.remove());
            if (data) {
                const icons = BADGES.filter((b) => badgeSet(name, data).has(b.id)).slice(0, 3).map((b) => b.icon).join('');
                if (icons) {
                    const tag = el('span', 'margin-left:6px; font-size:12px;', icons);
                    tag.className = 'codm-badges';
                    authorSpan.appendChild(tag);
                }
                card.style.borderLeft = '4px solid ' + bannerOf(data).accent;
            }
        });
        if (feedObserver) feedObserver.observe(feed, { childList: true, subtree: true });
    }
    function startFeedWatcher() {
        const feed = document.getElementById('globalVideoFeed');
        if (!feed) return;
        if (!feedObserver) feedObserver = new MutationObserver(decorateFeed);
        decorateFeed();
    }

    // ---------- Start ----------
    function init() {
        const section = document.getElementById('profileSection');
        if (section) {
            new MutationObserver(() => {
                if (section.style.display !== 'none') { watchMe(); refreshStats(); renderProfile(); }
            }).observe(section, { attributes: true, attributeFilter: ['style'] });
        }
        watchMe();
        startFeedWatcher();
        window.addEventListener('codm:auth-change', () => { watchMe(); startFeedWatcher(); decorateFeed(); });
        setInterval(() => { watchMe(); startFeedWatcher(); decorateFeed(); }, 15000);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();

    window.CodmCosmetics = { refreshStats, BANNERS, FRAMES, BADGES };
})();

// =====================================================================
// COMMUNITY POLLS & PREDICTIONS
// Paste at the END of script.js (after the profile banners module).
// Shows a "Polls & Predictions" box above the Global Video Feed.
//
// Firestore layout:
//   polls/{id}               question, type, options, counts, total, createdBy,
//                            createdAt, closesAt, status, correctOption
//   polls/{id}/votes/{user}  { option, user, at }  (one vote per username)
// =====================================================================
(function () {
    'use strict';

    const MAX_QUESTION = 140;
    const MAX_OPTION = 50;
    const MAX_OPTIONS = 4;
    const LIST_LIMIT = 10;
    const COLLAPSED_COUNT = 3;
    const NON_ADMIN_COOLDOWN_MS = 10 * 60 * 1000; // one new poll per 10 minutes for non-admin creators
    const DURATIONS = [
        { label: 'No time limit', ms: 0 },
        { label: '15 minutes', ms: 15 * 60 * 1000 },
        { label: '1 hour', ms: 60 * 60 * 1000 },
        { label: '6 hours', ms: 6 * 60 * 60 * 1000 },
        { label: '24 hours', ms: 24 * 60 * 60 * 1000 }
    ];

    // ---------- Helpers ----------
    function getDb() {
        if (typeof adminDb === 'function') return adminDb();
        return window.firebase && window.firebase.firestore ? window.firebase.firestore() : null;
    }
    function fv() { return window.firebase.firestore.FieldValue; }
    function me() { return (localStorage.getItem('codm_username') || '').trim(); }
    function isAdmin() { return typeof isAdminUser === 'function' && isAdminUser(); }
    function toast(message) {
        if (typeof showWelcomeToast === 'function') showWelcomeToast(message);
        else alert(message);
    }
    function el(tag, css, text) {
        const node = document.createElement(tag);
        if (css) node.style.cssText = css;
        if (text !== undefined) node.textContent = text;
        return node;
    }
    function millis(ts) { return ts && typeof ts.toMillis === 'function' ? ts.toMillis() : 0; }

    // Admins and users with the Creator (or Event Champion) badge can start polls.
    function canCreate() {
        const name = me();
        if (!name) return false;
        if (isAdmin()) return true;
        const profile = typeof registeredUsers !== 'undefined' ? registeredUsers.find((u) => u.id === name) : null;
        const badges = profile && Array.isArray(profile.badges) ? profile.badges : [];
        return badges.includes('creator') || badges.includes('champion');
    }
    async function suspended() {
        try {
            if (window.CodmBans && !isAdmin()) {
                const ban = await window.CodmBans.fetchActiveBan(me());
                if (ban) { toast('Your account is suspended.'); return true; }
            }
        } catch (error) { console.error('Ban check failed:', error); }
        return false;
    }

    // ---------- State ----------
    let polls = [];
    let myVotes = {};      // pollId -> optionId | null (null = hasn't voted)
    let expanded = false;
    let unsub = null;
    let box = null;
    let listWrap = null;
    let formWrap = null;
    let newBtn = null;

    function isEnded(poll) {
        if (poll.status !== 'open') return true;
        const closes = millis(poll.closesAt);
        return closes > 0 && closes <= Date.now();
    }
    function timeLabel(poll) {
        if (poll.status !== 'open') return poll.correctOption ? 'Resolved' : 'Closed';
        const closes = millis(poll.closesAt);
        if (!closes) return 'Open';
        const left = closes - Date.now();
        if (left <= 0) return poll.type === 'prediction' ? 'Voting ended, waiting for result' : 'Ended';
        const mins = Math.ceil(left / 60000);
        if (mins < 60) return 'Ends in ' + mins + ' min';
        const hours = Math.floor(mins / 60);
        return 'Ends in ' + hours + 'h ' + (mins % 60) + 'm';
    }
    function canManage(poll) { return isAdmin() || (me() && poll.createdBy === me()); }

    // ---------- Actions ----------
    async function vote(poll, optionId) {
        const db = getDb();
        const name = me();
        if (!db || !name) { toast('Log in to vote.'); return; }
        if (await suspended()) return;
        const pollRef = db.collection('polls').doc(poll.id);
        const voteRef = pollRef.collection('votes').doc(name);
        try {
            await db.runTransaction(async (tx) => {
                const pollSnap = await tx.get(pollRef);
                const voteSnap = await tx.get(voteRef);
                if (!pollSnap.exists) throw new Error('This poll was removed.');
                const data = pollSnap.data();
                if (data.status !== 'open') throw new Error('This poll is closed.');
                const closes = millis(data.closesAt);
                if (closes && closes <= Date.now()) throw new Error('Voting has ended.');
                if (voteSnap.exists) throw new Error('You already voted.');
                if (!Array.isArray(data.options) || !data.options.some((o) => o.id === optionId)) throw new Error('Invalid option.');
                tx.set(voteRef, { option: optionId, user: name, at: fv().serverTimestamp() });
                tx.update(pollRef, { ['counts.' + optionId]: fv().increment(1), total: fv().increment(1) });
            });
            myVotes[poll.id] = optionId;
            render();
        } catch (error) {
            console.error('Vote failed:', error);
            toast(error.message || 'Could not vote.');
            loadMyVote(poll.id, true);
        }
    }

    async function closePoll(poll, correctOption) {
        if (!canManage(poll)) return;
        const update = { status: 'closed' };
        if (correctOption) update.correctOption = correctOption;
        try {
            await getDb().collection('polls').doc(poll.id).update(update);
            toast(correctOption ? 'Result saved.' : 'Poll closed.');
        } catch (error) {
            console.error('Close failed:', error);
            toast('Could not update the poll.');
        }
    }

    async function deletePoll(poll) {
        if (!canManage(poll)) return;
        if (!confirm('Delete this poll and all its votes?')) return;
        const db = getDb();
        try {
            const pollRef = db.collection('polls').doc(poll.id);
            const votes = await pollRef.collection('votes').get();
            const docs = votes.docs;
            for (let i = 0; i < docs.length; i += 400) {
                const batch = db.batch();
                docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
                await batch.commit();
            }
            await pollRef.delete();
            toast('Poll deleted.');
        } catch (error) {
            console.error('Delete failed:', error);
            toast('Could not delete the poll.');
        }
    }

    async function loadMyVote(pollId, force) {
        const db = getDb();
        const name = me();
        if (!db || !name) return;
        if (!force && myVotes[pollId] !== undefined) return;
        try {
            const snap = await db.collection('polls').doc(pollId).collection('votes').doc(name).get();
            myVotes[pollId] = snap.exists ? snap.data().option : null;
            render();
        } catch (error) {
            console.error('Could not read your vote:', error);
        }
    }

    // ---------- Create form ----------
    function buildForm() {
        formWrap.replaceChildren();
        const inputCss = 'width:100%; box-sizing:border-box; padding:8px; margin-bottom:6px; border-radius:6px; border:1px solid #475569; background:#0f172a; color:#f8fafc;';

        const question = el('input', inputCss);
        question.placeholder = 'Question, e.g. Who wins tonight\'s match?';
        question.maxLength = MAX_QUESTION;
        formWrap.appendChild(question);

        const optionInputs = [];
        for (let i = 0; i < MAX_OPTIONS; i++) {
            const input = el('input', inputCss);
            input.placeholder = 'Option ' + (i + 1) + (i < 2 ? '' : ' (optional)');
            input.maxLength = MAX_OPTION;
            optionInputs.push(input);
            formWrap.appendChild(input);
        }

        const row = el('div', 'display:flex; gap:6px; margin-bottom:6px;');
        const type = el('select', inputCss + ' margin-bottom:0; flex:1;');
        [['poll', '📊 Quick poll'], ['prediction', '🎯 Match prediction']].forEach(([value, label]) => {
            const o = document.createElement('option');
            o.value = value;
            o.textContent = label;
            type.appendChild(o);
        });
        const duration = el('select', inputCss + ' margin-bottom:0; flex:1;');
        DURATIONS.forEach((d, i) => {
            const o = document.createElement('option');
            o.value = String(i);
            o.textContent = d.label;
            duration.appendChild(o);
        });
        row.append(type, duration);
        formWrap.appendChild(row);

        const create = el('button', 'width:100%; padding:9px; border:none; border-radius:8px; background:#22c55e; color:#fff; font-weight:bold; cursor:pointer;', 'Post');
        create.type = 'button';
        create.addEventListener('click', async () => {
            const text = question.value.trim();
            const options = optionInputs.map((i) => i.value.trim()).filter(Boolean);
            const unique = new Set(options.map((o) => o.toLowerCase()));
            if (!text) { toast('Write a question.'); return; }
            if (options.length < 2) { toast('Add at least 2 options.'); return; }
            if (unique.size !== options.length) { toast('Options must be different.'); return; }
            create.disabled = true;
            const ok = await createPoll(text, options, type.value, DURATIONS[Number(duration.value)].ms);
            create.disabled = false;
            if (ok) { formWrap.style.display = 'none'; buildForm(); }
        });
        formWrap.appendChild(create);
    }

    async function createPoll(text, options, type, durationMs) {
        const db = getDb();
        const name = me();
        if (!db || !name) { toast('Log in first.'); return false; }
        if (!canCreate()) { toast('Only admins and Creators can start polls.'); return false; }
        if (await suspended()) return false;
        if (!isAdmin()) {
            const last = Number(localStorage.getItem('codm_last_poll_at') || 0);
            if (Date.now() - last < NON_ADMIN_COOLDOWN_MS) {
                toast('Please wait a few minutes before posting another poll.');
                return false;
            }
        }
        const counts = {};
        const list = options.map((optionText, i) => {
            counts['o' + (i + 1)] = 0;
            return { id: 'o' + (i + 1), text: optionText };
        });
        try {
            await db.collection('polls').add({
                question: text,
                type,
                options: list,
                counts,
                total: 0,
                createdBy: name,
                createdAt: fv().serverTimestamp(),
                closesAt: durationMs ? window.firebase.firestore.Timestamp.fromMillis(Date.now() + durationMs) : null,
                status: 'open',
                correctOption: null
            });
            if (!isAdmin()) localStorage.setItem('codm_last_poll_at', String(Date.now()));
            toast('Posted!');
            return true;
        } catch (error) {
            console.error('Create poll failed:', error);
            toast('Could not post the poll.');
            return false;
        }
    }

    // ---------- Rendering ----------
    function smallBtn(label, color, handler) {
        const b = el('button', 'width:auto !important; flex:none; padding:5px 9px; border:none; border-radius:6px; color:#fff; font-size:11px; font-weight:bold; cursor:pointer; background:' + color + ';', label);
        b.type = 'button';
        b.addEventListener('click', handler);
        return b;
    }

    function renderPollCard(poll) {
        const card = el('div', 'background:#1e293b; padding:12px; border-radius:12px; border:1px solid #334155; margin-bottom:10px;');
        const ended = isEnded(poll);
        const voted = myVotes[poll.id];
        const showResults = ended || (voted !== undefined && voted !== null);

        const top = el('div', 'display:flex; justify-content:space-between; align-items:center; margin-bottom:6px; font-size:11px; color:#94a3b8;');
        top.appendChild(el('span', 'font-weight:bold; color:' + (poll.type === 'prediction' ? '#f59e0b' : '#38bdf8') + ';', poll.type === 'prediction' ? '🎯 PREDICTION' : '📊 POLL'));
        top.appendChild(el('span', '', timeLabel(poll)));
        card.appendChild(top);
        card.appendChild(el('div', 'font-weight:bold; color:#f8fafc; margin-bottom:10px; overflow-wrap:anywhere;', poll.question || ''));

        const options = Array.isArray(poll.options) ? poll.options : [];
        const total = Number(poll.total) || 0;
        options.forEach((option) => {
            const count = Number((poll.counts || {})[option.id]) || 0;
            if (!showResults) {
                const btn = el('button', 'display:block; width:100%; text-align:left; margin-bottom:6px; padding:9px; border-radius:8px; border:1px solid #475569; background:#0f172a; color:#f8fafc; cursor:pointer;', option.text);
                btn.type = 'button';
                btn.addEventListener('click', () => vote(poll, option.id));
                card.appendChild(btn);
                return;
            }
            const pct = total ? Math.round((count / total) * 100) : 0;
            const isCorrect = poll.correctOption === option.id;
            const mine = voted === option.id;
            const bar = el('div', 'position:relative; margin-bottom:6px; border-radius:8px; overflow:hidden; background:#0f172a; border:1px solid ' + (isCorrect ? '#22c55e' : mine ? '#38bdf8' : '#334155') + ';');
            bar.appendChild(el('div', 'position:absolute; inset:0 auto 0 0; width:' + pct + '%; background:' + (isCorrect ? '#16653480' : '#0ea5e955') + ';'));
            const label = el('div', 'position:relative; display:flex; justify-content:space-between; gap:8px; padding:8px 10px; font-size:13px; color:#f8fafc;');
            label.appendChild(el('span', 'overflow-wrap:anywhere;', (isCorrect ? '✅ ' : '') + option.text + (mine ? '  (your vote)' : '')));
            label.appendChild(el('span', 'font-weight:bold; white-space:nowrap;', pct + '% · ' + count));
            bar.appendChild(label);
            card.appendChild(bar);
        });

        if (poll.type === 'prediction' && poll.correctOption && voted) {
            card.appendChild(el('div', 'font-size:12px; margin-top:4px; color:' + (voted === poll.correctOption ? '#22c55e' : '#f87171') + ';',
                voted === poll.correctOption ? '🎯 You called it!' : 'Not this time.'));
        }

        const foot = el('div', 'display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:6px; margin-top:8px; font-size:11px; color:#64748b;');
        foot.appendChild(el('span', '', total + ' vote' + (total === 1 ? '' : 's') + ' · by ' + (poll.createdBy || 'Unknown')));
        const actions = el('div', 'display:flex; flex-wrap:wrap; gap:6px; align-items:center;');
        if (canManage(poll)) {
            if (poll.type === 'prediction' && !poll.correctOption) {
                options.forEach((option) => {
                    actions.appendChild(smallBtn('✔ ' + option.text.slice(0, 14), '#16a34a', () => {
                        if (confirm('Mark "' + option.text + '" as the correct result? This closes the prediction.')) closePoll(poll, option.id);
                    }));
                });
            }
            if (poll.status === 'open' && !poll.correctOption && poll.type !== 'prediction') {
                actions.appendChild(smallBtn('Close', '#f59e0b', () => closePoll(poll)));
            }
            actions.appendChild(smallBtn('Delete', '#ef4444', () => deletePoll(poll)));
        }
        foot.appendChild(actions);
        card.appendChild(foot);
        return card;
    }

    function render() {
        if (!box) return;
        const name = me();
        box.style.display = name ? 'block' : 'none';
        if (!name) return;
        newBtn.style.display = canCreate() ? 'inline-block' : 'none';

        // Open polls first, then closed ones; newest first inside each group.
        const sorted = polls.slice().sort((a, b) => {
            const ea = isEnded(a) ? 1 : 0;
            const eb = isEnded(b) ? 1 : 0;
            if (ea !== eb) return ea - eb;
            return millis(b.createdAt) - millis(a.createdAt);
        });
        listWrap.replaceChildren();
        if (!sorted.length) {
            listWrap.appendChild(el('p', 'color:#94a3b8; font-size:12px; margin:0;', 'No polls yet.'));
            return;
        }
        const visible = expanded ? sorted : sorted.slice(0, COLLAPSED_COUNT);
        visible.forEach((poll) => listWrap.appendChild(renderPollCard(poll)));
        if (sorted.length > COLLAPSED_COUNT) {
            const toggle = smallBtn(expanded ? 'Show less' : 'Show all (' + sorted.length + ')', '#334155', () => { expanded = !expanded; render(); });
            listWrap.appendChild(toggle);
        }
    }

    // ---------- Setup ----------
    function mount() {
        if (box) return true;
        const feed = document.getElementById('globalVideoFeed');
        if (!feed || !feed.parentElement) return false;

        box = el('div', 'background:#0f172a; border:1px solid #334155; border-radius:12px; padding:12px; margin:16px 0; display:none;');
        box.id = 'codmPollsBox';

        const header = el('div', 'display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;');
        header.appendChild(el('div', 'color:#f8fafc; font-weight:bold; font-size:15px;', '📊 Polls & Predictions'));
        newBtn = smallBtn('+ New', '#22c55e', () => {
            formWrap.style.display = formWrap.style.display === 'none' ? 'block' : 'none';
        });
        newBtn.style.display = 'none';
        header.appendChild(newBtn);
        box.appendChild(header);

        formWrap = el('div', 'display:none; margin-bottom:12px; padding:10px; background:#1e293b; border-radius:10px;');
        buildForm();
        box.appendChild(formWrap);

        listWrap = el('div');
        box.appendChild(listWrap);

        // Put it above the "Global Video Feed" heading when that heading is right before the feed.
        const heading = document.getElementById('globalFeedHeading') || (feed.previousElementSibling && feed.previousElementSibling.tagName === 'H3' ? feed.previousElementSibling : feed);
        heading.parentElement.insertBefore(box, heading);
        return true;
    }

    function startListener() {
        if (unsub) return;
        const db = getDb();
        if (!db) return;
        unsub = db.collection('polls').orderBy('createdAt', 'desc').limit(LIST_LIMIT).onSnapshot((snap) => {
            polls = snap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
            polls.forEach((p) => loadMyVote(p.id, false));
            render();
        }, (error) => console.error('Polls listener error:', error));
    }

    let lastUser = '';
    function tick() {
        if (!mount()) return;
        startListener();
        if (me() !== lastUser) { lastUser = me(); myVotes = {}; polls.forEach((p) => loadMyVote(p.id, false)); }
        render(); // refreshes countdowns and the "+ New" button
    }

    function init() {
        tick();
        window.addEventListener('codm:auth-change', tick);
        setInterval(tick, 10000);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();

    window.CodmPolls = { vote, createPoll };
})();

// =====================================================================
// CLIP HIGHLIGHTS & LEADERBOARD
// Adds a "🏆 Clips" tab: share a clip link (YouTube or direct video/image)
// or a screenshot, upvote other players' clips, and see the top clips and
// top creators. Paste at the END of script.js.
// (switchTab also needs 'clipsSection' added to its sections list and a
//  call to window.CodmClips.onTab(); the updated script already has both.)
//
// Firestore layout:  clips/{id}
//   user, kind ('youtube' | 'video' | 'image'), src, caption, tag,
//   voters [usernames], reports [usernames], createdAt
// =====================================================================
(function () {
    'use strict';

    const LOAD_LIMIT = 100;      // newest clips kept in memory for the lists and leaderboards
    const PAGE_SIZE = 20;
    const MAX_CAPTION = 100;
    const MAX_IMAGE_CHARS = 420000;   // keeps a screenshot well under Firestore's 1 MB document limit
    const HIDE_AT_REPORTS = 3;        // clips with this many reports are hidden from regular users
    const POST_COOLDOWN_MS = 2 * 60 * 1000;
    const TAGS = ['Clutch', 'Skill shot', 'Funny', 'Screenshot', 'Other'];
    const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
    const VIEWS = [
        { id: 'new', label: '🆕 New' },
        { id: 'week', label: '🔥 Top this week' },
        { id: 'all', label: '👑 Top clips' },
        { id: 'creators', label: '🏅 Creators' }
    ];

    // ---------- Helpers ----------
    function getDb() {
        if (typeof adminDb === 'function') return adminDb();
        return window.firebase && window.firebase.firestore ? window.firebase.firestore() : null;
    }
    function fv() { return window.firebase.firestore.FieldValue; }
    function me() { return (localStorage.getItem('codm_username') || '').trim(); }
    function isAdmin() { return typeof isAdminUser === 'function' && isAdminUser(); }
    function toast(message) {
        if (typeof showWelcomeToast === 'function') showWelcomeToast(message);
        else alert(message);
    }
    function el(tag, css, text) {
        const node = document.createElement(tag);
        if (css) node.style.cssText = css;
        if (text !== undefined) node.textContent = text;
        return node;
    }
    function millis(ts) { return ts && typeof ts.toMillis === 'function' ? ts.toMillis() : 0; }
    function timeAgo(ms) {
        if (!ms) return 'just now';
        const sec = Math.max(1, Math.floor((Date.now() - ms) / 1000));
        if (sec < 60) return sec + 's ago';
        if (sec < 3600) return Math.floor(sec / 60) + 'm ago';
        if (sec < 86400) return Math.floor(sec / 3600) + 'h ago';
        return Math.floor(sec / 86400) + 'd ago';
    }
    async function suspended() {
        try {
            if (window.CodmBans && !isAdmin()) {
                const ban = await window.CodmBans.fetchActiveBan(me());
                if (ban) { toast('Your account is suspended.'); return true; }
            }
        } catch (error) { console.error('Ban check failed:', error); }
        return false;
    }
    function badgeIcons(name) {
        const cosmetics = window.CodmCosmetics;
        const profile = typeof registeredUsers !== 'undefined' ? registeredUsers.find((u) => u.id === name) : null;
        if (!cosmetics || !profile || !Array.isArray(profile.badges)) return '';
        return cosmetics.BADGES.filter((b) => profile.badges.includes(b.id)).slice(0, 3).map((b) => b.icon).join('');
    }

    // Accepts YouTube links and direct https video/image links. Anything else is rejected.
    function parseLink(raw) {
        let u;
        try { u = new URL(String(raw).trim()); } catch { return null; }
        if (u.protocol !== 'https:') return null;
        const host = u.hostname.replace(/^(www|m)\./, '');
        let id = null;
        if (host === 'youtu.be') id = u.pathname.slice(1, 12);
        else if (host === 'youtube.com') {
            if (u.pathname === '/watch') id = u.searchParams.get('v');
            else {
                const m = u.pathname.match(/^\/(shorts|embed|live)\/([A-Za-z0-9_-]{11})/);
                if (m) id = m[2];
            }
        }
        if (id && /^[A-Za-z0-9_-]{11}$/.test(id)) return { kind: 'youtube', src: id };
        const path = u.pathname.toLowerCase();
        if (/\.(mp4|webm|mov)$/.test(path)) return { kind: 'video', src: u.href };
        if (/\.(png|jpe?g|webp|gif)$/.test(path)) return { kind: 'image', src: u.href };
        return null;
    }

    function resizeImage(file) {
        return new Promise((resolve, reject) => {
            const url = URL.createObjectURL(file);
            const img = new Image();
            img.onload = () => {
                const scale = Math.min(1, 960 / Math.max(img.width, img.height));
                const canvas = document.createElement('canvas');
                canvas.width = Math.max(1, Math.round(img.width * scale));
                canvas.height = Math.max(1, Math.round(img.height * scale));
                canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
                let quality = 0.75;
                let out = canvas.toDataURL('image/jpeg', quality);
                while (out.length > MAX_IMAGE_CHARS && quality > 0.4) {
                    quality -= 0.1;
                    out = canvas.toDataURL('image/jpeg', quality);
                }
                URL.revokeObjectURL(url);
                if (out.length > MAX_IMAGE_CHARS) reject(new Error('That image is too large. Try a smaller screenshot.'));
                else resolve(out);
            };
            img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that image.')); };
            img.src = url;
        });
    }

    // ---------- State ----------
    let section = null;
    let formWrap = null;
    let tabsWrap = null;
    let listWrap = null;
    let clips = [];
    let view = 'new';
    let shown = PAGE_SIZE;
    let unsub = null;

    // ---------- Actions ----------
    async function toggleVote(clip) {
        const name = me();
        if (!name) { toast('Log in to vote.'); return; }
        if (clip.user === name) { toast('You can\'t vote on your own clip.'); return; }
        if (await suspended()) return;
        const voted = (clip.voters || []).includes(name);
        try {
            await getDb().collection('clips').doc(clip.id).update({
                voters: voted ? fv().arrayRemove(name) : fv().arrayUnion(name)
            });
        } catch (error) {
            console.error('Vote failed:', error);
            toast('Could not save your vote.');
        }
    }

    async function reportClip(clip) {
        const name = me();
        if (!name) { toast('Log in to report.'); return; }
        if ((clip.reports || []).includes(name)) { toast('You already reported this clip.'); return; }
        if (!confirm('Report this clip for breaking the community guidelines?')) return;
        try {
            await getDb().collection('clips').doc(clip.id).update({ reports: fv().arrayUnion(name) });
            toast('Thanks, the report was sent.');
        } catch (error) {
            console.error('Report failed:', error);
            toast('Could not send the report.');
        }
    }

    async function deleteClip(clip) {
        if (!(isAdmin() || clip.user === me())) return;
        if (!confirm('Delete this clip?')) return;
        try {
            await getDb().collection('clips').doc(clip.id).delete();
            toast('Clip deleted.');
        } catch (error) {
            console.error('Delete failed:', error);
            toast('Could not delete the clip.');
        }
    }

    async function clearReports(clip) {
        if (!isAdmin()) return;
        try {
            await getDb().collection('clips').doc(clip.id).update({ reports: [] });
            toast('Reports cleared.');
        } catch (error) {
            console.error('Clear reports failed:', error);
            toast('Could not clear the reports.');
        }
    }

    async function postClip(parsed, caption, tag) {
        const db = getDb();
        const name = me();
        if (!db || !name) { toast('Log in first.'); return false; }
        if (await suspended()) return false;
        if (!isAdmin()) {
            const last = Number(localStorage.getItem('codm_last_clip_at') || 0);
            if (Date.now() - last < POST_COOLDOWN_MS) { toast('Please wait a couple of minutes before sharing another clip.'); return false; }
        }
        try {
            await db.collection('clips').add({
                user: name,
                kind: parsed.kind,
                src: parsed.src,
                caption,
                tag,
                voters: [],
                reports: [],
                createdAt: fv().serverTimestamp()
            });
            if (!isAdmin()) localStorage.setItem('codm_last_clip_at', String(Date.now()));
            toast('Clip shared!');
            return true;
        } catch (error) {
            console.error('Post clip failed:', error);
            toast('Could not share the clip.');
            return false;
        }
    }

    // ---------- Form ----------
    function buildForm() {
        formWrap.replaceChildren();
        const css = 'width:100%; box-sizing:border-box; padding:8px; margin-bottom:6px; border-radius:6px; border:1px solid #475569; background:#0f172a; color:#f8fafc;';

        const mode = el('select', css);
        [['link', '🔗 Clip link (YouTube or direct video/image)'], ['shot', '🖼️ Screenshot from my device']].forEach(([value, label]) => {
            const o = document.createElement('option');
            o.value = value;
            o.textContent = label;
            mode.appendChild(o);
        });
        const link = el('input', css);
        link.placeholder = 'https://youtube.com/shorts/...';
        const file = el('input', css);
        file.type = 'file';
        file.accept = 'image/*';
        file.style.display = 'none';
        mode.addEventListener('change', () => {
            link.style.display = mode.value === 'link' ? 'block' : 'none';
            file.style.display = mode.value === 'shot' ? 'block' : 'none';
        });

        const caption = el('input', css);
        caption.placeholder = 'Caption (e.g. 1v4 clutch on Hardpoint)';
        caption.maxLength = MAX_CAPTION;
        const tag = el('select', css);
        TAGS.forEach((t) => {
            const o = document.createElement('option');
            o.value = t;
            o.textContent = t;
            tag.appendChild(o);
        });

        const post = el('button', 'width:100%; padding:9px; border:none; border-radius:8px; background:#22c55e; color:#fff; font-weight:bold; cursor:pointer;', 'Share clip');
        post.type = 'button';
        post.addEventListener('click', async () => {
            const text = caption.value.trim();
            if (!text) { toast('Add a short caption.'); return; }
            post.disabled = true;
            try {
                let parsed;
                if (mode.value === 'link') {
                    parsed = parseLink(link.value);
                    if (!parsed) { toast('Use an https YouTube link, or a direct .mp4 / .webm / .jpg / .png link.'); return; }
                } else {
                    if (!file.files || !file.files[0]) { toast('Choose a screenshot.'); return; }
                    parsed = { kind: 'image', src: await resizeImage(file.files[0]) };
                }
                if (await postClip(parsed, text, tag.value)) {
                    formWrap.style.display = 'none';
                    buildForm();
                    view = 'new';
                    shown = PAGE_SIZE;
                    render();
                }
            } catch (error) {
                toast(error.message || 'Could not share the clip.');
            } finally {
                post.disabled = false;
            }
        });
        formWrap.append(mode, link, file, caption, tag, post);
    }

    // ---------- Rendering ----------
    function smallBtn(label, color, handler) {
        const b = el('button', 'width:auto !important; flex:none; padding:6px 10px; border:none; border-radius:6px; color:#fff; font-size:12px; font-weight:bold; cursor:pointer; background:' + color + ';', label);
        b.type = 'button';
        b.addEventListener('click', handler);
        return b;
    }

    function renderMedia(clip) {
        const wrap = el('div', 'border-radius:8px; overflow:hidden; background:#000; margin-bottom:8px;');
        if (clip.kind === 'youtube' && /^[A-Za-z0-9_-]{11}$/.test(clip.src || '')) {
            const frame = document.createElement('iframe');
            frame.src = 'https://www.youtube.com/embed/' + clip.src;
            frame.style.cssText = 'width:100%; height:220px; border:none; display:block;';
            frame.loading = 'lazy';
            frame.allowFullscreen = true;
            frame.referrerPolicy = 'strict-origin-when-cross-origin';
            wrap.appendChild(frame);
        } else if (clip.kind === 'video' && /^https:\/\//i.test(clip.src || '')) {
            const video = document.createElement('video');
            video.src = clip.src;
            video.controls = true;
            video.preload = 'metadata';
            video.playsInline = true;
            video.style.cssText = 'width:100%; max-height:260px; display:block; background:#000;';
            wrap.appendChild(video);
        } else if (clip.kind === 'image' && (/^https:\/\//i.test(clip.src || '') || /^data:image\/jpeg;base64,/i.test(clip.src || ''))) {
            const img = document.createElement('img');
            img.src = clip.src;
            img.alt = clip.caption || 'Screenshot';
            img.loading = 'lazy';
            img.style.cssText = 'width:100%; max-height:300px; object-fit:contain; display:block;';
            wrap.appendChild(img);
        } else {
            wrap.appendChild(el('div', 'padding:20px; color:#94a3b8; font-size:12px; text-align:center;', 'Media unavailable.'));
        }
        return wrap;
    }

    function renderClipCard(clip, rank) {
        const name = me();
        const votes = (clip.voters || []).length;
        const reports = (clip.reports || []).length;
        const card = el('div', 'background:#1e293b; padding:12px; border-radius:12px; border:1px solid ' + (rank === 1 ? '#facc15' : '#334155') + '; margin-bottom:12px;');

        const head = el('div', 'display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;');
        const who = el('span', 'font-weight:bold; color:#f8fafc;', (rank ? ['🥇', '🥈', '🥉'][rank - 1] + ' ' : '') + (clip.user || 'Unknown') + ' ' + badgeIcons(clip.user));
        head.appendChild(who);
        head.appendChild(el('span', 'font-size:11px; color:#94a3b8;', (clip.tag || 'Clip') + ' · ' + timeAgo(millis(clip.createdAt))));
        card.appendChild(head);
        card.appendChild(el('div', 'color:#cbd5e1; font-size:14px; margin-bottom:8px; overflow-wrap:anywhere;', clip.caption || ''));
        card.appendChild(renderMedia(clip));

        const row = el('div', 'display:flex; flex-wrap:wrap; gap:6px; align-items:center;');
        const voted = name && (clip.voters || []).includes(name);
        row.appendChild(smallBtn((voted ? '▲ Voted ' : '△ Upvote ') + votes, voted ? '#0ea5e9' : '#334155', () => toggleVote(clip)));
        if (name && clip.user !== name) row.appendChild(smallBtn('🚩 Report', '#475569', () => reportClip(clip)));
        if (isAdmin() && reports > 0) {
            row.appendChild(el('span', 'font-size:11px; color:#f87171;', reports + ' report' + (reports === 1 ? '' : 's')));
            row.appendChild(smallBtn('Clear reports', '#16a34a', () => clearReports(clip)));
        }
        if (isAdmin() || clip.user === name) row.appendChild(smallBtn('Delete', '#ef4444', () => deleteClip(clip)));
        card.appendChild(row);
        return card;
    }

    function visibleClips() {
        const name = me();
        return clips.filter((c) => {
            if ((c.reports || []).length < HIDE_AT_REPORTS) return true;
            return isAdmin() || c.user === name;
        });
    }
    function byVotes(a, b) {
        const diff = (b.voters || []).length - (a.voters || []).length;
        return diff !== 0 ? diff : millis(b.createdAt) - millis(a.createdAt);
    }

    function renderCreators(list) {
        const totals = {};
        list.forEach((c) => {
            const key = c.user || 'Unknown';
            totals[key] = totals[key] || { name: key, votes: 0, clips: 0 };
            totals[key].votes += (c.voters || []).length;
            totals[key].clips += 1;
        });
        const rows = Object.values(totals).sort((a, b) => b.votes - a.votes || b.clips - a.clips).slice(0, 10);
        if (!rows.length) { listWrap.appendChild(el('p', 'color:#94a3b8; font-size:13px;', 'No creators yet.')); return; }
        rows.forEach((r, i) => {
            const row = el('div', 'display:flex; justify-content:space-between; align-items:center; gap:8px; background:#1e293b; border:1px solid ' + (i === 0 ? '#facc15' : '#334155') + '; border-radius:10px; padding:10px 12px; margin-bottom:8px;');
            row.appendChild(el('span', 'color:#f8fafc; font-weight:bold; overflow-wrap:anywhere;', (['🥇', '🥈', '🥉'][i] || '#' + (i + 1)) + ' ' + r.name + ' ' + badgeIcons(r.name)));
            row.appendChild(el('span', 'color:#94a3b8; font-size:12px; white-space:nowrap;', r.votes + ' votes · ' + r.clips + ' clip' + (r.clips === 1 ? '' : 's')));
            listWrap.appendChild(row);
        });
        listWrap.appendChild(el('p', 'color:#64748b; font-size:11px; margin:6px 0 0;', 'Based on the latest ' + LOAD_LIMIT + ' clips.'));
    }

    function render() {
        if (!section) return;
        tabsWrap.replaceChildren();
        VIEWS.forEach((v) => {
            const active = v.id === view;
            const b = el('button', 'flex:1; min-width:max-content; padding:8px 10px; border-radius:8px; border:1px solid ' + (active ? '#38bdf8' : '#334155') + '; background:' + (active ? '#0c4a6e' : '#0f172a') + '; color:#f8fafc; font-size:12px; font-weight:bold; cursor:pointer;', v.label);
            b.type = 'button';
            b.addEventListener('click', () => { view = v.id; shown = PAGE_SIZE; render(); });
            tabsWrap.appendChild(b);
        });

        listWrap.replaceChildren();
        const list = visibleClips();
        if (view === 'creators') { renderCreators(list); return; }
        if (!list.length) { listWrap.appendChild(el('p', 'color:#94a3b8; font-size:13px; text-align:center; padding:20px;', 'No clips yet. Be the first to share one!')); return; }

        let sorted;
        if (view === 'week') sorted = list.filter((c) => Date.now() - millis(c.createdAt) <= WEEK_MS).sort(byVotes);
        else if (view === 'all') sorted = list.slice().sort(byVotes);
        else sorted = list.slice().sort((a, b) => millis(b.createdAt) - millis(a.createdAt));

        if (!sorted.length) { listWrap.appendChild(el('p', 'color:#94a3b8; font-size:13px; text-align:center; padding:20px;', 'Nothing here yet this week.')); return; }
        sorted.slice(0, shown).forEach((clip, i) => {
            const ranked = view !== 'new' && i < 3 && (clip.voters || []).length > 0;
            listWrap.appendChild(renderClipCard(clip, ranked ? i + 1 : 0));
        });
        if (sorted.length > shown) {
            const more = smallBtn('Show more (' + (sorted.length - shown) + ')', '#334155', () => { shown += PAGE_SIZE; render(); });
            more.style.width = '100%';
            listWrap.appendChild(more);
        }
    }

    // ---------- Mounting the tab ----------
    function mount() {
        if (section) return true;
        const arcade = document.getElementById('arcadeSection');
        if (!arcade || !arcade.parentElement) return false;

        section = document.getElementById('clipsSection');
        if (!section) {
            section = el('div');
            section.id = 'clipsSection';
            section.className = 'app-section';
            section.style.display = 'none';
            arcade.insertAdjacentElement('afterend', section);
        }
        section.replaceChildren();
        section.appendChild(el('h4', 'color:#ff4655; margin-bottom:6px;', '🏆 Clip Highlights'));
        section.appendChild(el('p', 'color:#94a3b8; font-size:13px; margin:0 0 12px;', 'Share your best gameplay moments and screenshots, and upvote the best ones.'));

        const toggle = smallBtn('+ Share a clip', '#22c55e', () => {
            if (!me()) { toast('Log in to share a clip.'); return; }
            formWrap.style.display = formWrap.style.display === 'none' ? 'block' : 'none';
        });
        toggle.style.marginBottom = '10px';
        section.appendChild(toggle);

        formWrap = el('div', 'display:none; margin-bottom:12px; padding:10px; background:#1e293b; border-radius:10px;');
        buildForm();
        section.appendChild(formWrap);

        tabsWrap = el('div', 'display:flex; gap:6px; overflow-x:auto; margin-bottom:12px;');
        section.appendChild(tabsWrap);
        listWrap = el('div');
        section.appendChild(listWrap);

        // Add a bottom-nav button after Arcade (skipped if there is already one).
        if (!document.getElementById('clipsNavBtn')) {
            const arcadeBtn = document.querySelector('.bottom-nav .nav-btn[onclick*="arcadeSection"]');
            if (arcadeBtn) {
                const btn = el('button', '', '🏆 Clips');
                btn.type = 'button';
                btn.id = 'clipsNavBtn';
                btn.className = 'nav-btn';
                btn.addEventListener('click', (e) => window.switchTab('clipsSection', e));
                arcadeBtn.insertAdjacentElement('afterend', btn);
            }
        }
        return true;
    }

    function startListener() {
        if (unsub) return;
        const db = getDb();
        if (!db) return;
        unsub = db.collection('clips').orderBy('createdAt', 'desc').limit(LOAD_LIMIT).onSnapshot((snap) => {
            clips = snap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
            render();
        }, (error) => console.error('Clips listener error:', error));
    }

    // Called by switchTab when the Clips tab opens. The listener only starts on the first visit.
    function onTab() {
        if (!mount()) return;
        startListener();
        render();
    }

    // Create the tab button early so it is visible before the first visit.
    function init() { mount(); }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();

    window.CodmClips = { onTab, parseLink };
})();

// =====================================================================
// WATCH PARTIES
// Adds a "🎉 Party" tab: the host starts a room from a YouTube or Twitch
// link, friends join with a 6-letter code (or from the open rooms list),
// and everyone gets live chat and floating emoji reactions.
//   YouTube: playback is synced (the host's play, pause and seek are copied).
//   Twitch:  live channels only. A live stream is already the same for everyone,
//            so the room shares the channel plus chat and reactions.
// Paste at the END of script.js. (switchTab also needs 'partySection' in its
// sections list and a call to window.CodmParty.onTab(tabKey); the updated
// script already has both.)
//
// Firestore layout:
//   watchParties/{id}                title, host, code, kind, sourceId, status,
//                                    state {playing, position}, createdAt, lastActive
//   watchParties/{id}/messages/{id}  kind ('chat' | 'reaction'), user, text | emoji, at
//   watchParties/{id}/members/{user} user, lastSeen   (who is watching right now)
// =====================================================================
(function () {
    'use strict';

    const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const YT_HEARTBEAT_MS = 5000;        // host sends position this often
    const TWITCH_HEARTBEAT_MS = 60000;   // host just marks the room as active
    const PRESENCE_MS = 20000;
    const PRESENCE_TTL_MS = 70000;
    const ROOM_FRESH_MS = 3 * 60 * 60 * 1000;
    const CREATE_COOLDOWN_MS = 5 * 60 * 1000;
    const MAX_TITLE = 60;
    const MAX_CHAT = 200;
    const DRIFT_LIMIT_S = 2;             // viewers re-seek when they are this far from the host
    const REACTIONS = ['🔥', '😂', '😮', '👏', '💀', '🎯'];

    // ---------- Helpers ----------
    function getDb() {
        if (typeof adminDb === 'function') return adminDb();
        return window.firebase && window.firebase.firestore ? window.firebase.firestore() : null;
    }
    function fv() { return window.firebase.firestore.FieldValue; }
    function me() { return (localStorage.getItem('codm_username') || '').trim(); }
    function isAdmin() { return typeof isAdminUser === 'function' && isAdminUser(); }
    function toast(message) {
        if (typeof showWelcomeToast === 'function') showWelcomeToast(message);
        else alert(message);
    }
    function el(tag, css, text) {
        const node = document.createElement(tag);
        if (css) node.style.cssText = css;
        if (text !== undefined) node.textContent = text;
        return node;
    }
    function millis(ts) { return ts && typeof ts.toMillis === 'function' ? ts.toMillis() : 0; }
    async function suspended() {
        try {
            if (window.CodmBans && !isAdmin()) {
                const ban = await window.CodmBans.fetchActiveBan(me());
                if (ban) { toast('Your account is suspended.'); return true; }
            }
        } catch (error) { console.error('Ban check failed:', error); }
        return false;
    }
    function smallBtn(label, color, handler) {
        const b = el('button', 'width:auto !important; flex:none; padding:7px 11px; border:none; border-radius:8px; color:#fff; font-size:12px; font-weight:bold; cursor:pointer; background:' + color + ';', label);
        b.type = 'button';
        b.addEventListener('click', handler);
        return b;
    }

    // Accepts YouTube links and live Twitch channel links. Anything else is rejected.
    function parseSource(raw) {
        let u;
        try { u = new URL(String(raw).trim()); } catch { return null; }
        if (u.protocol !== 'https:') return null;
        const host = u.hostname.replace(/^(www|m)\./, '');
        if (host === 'youtu.be' || host === 'youtube.com') {
            let id = null;
            if (host === 'youtu.be') id = u.pathname.slice(1, 12);
            else if (u.pathname === '/watch') id = u.searchParams.get('v');
            else {
                const m = u.pathname.match(/^\/(shorts|embed|live)\/([A-Za-z0-9_-]{11})/);
                if (m) id = m[2];
            }
            return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? { kind: 'youtube', sourceId: id } : null;
        }
        if (host === 'twitch.tv') {
            const m = u.pathname.match(/^\/([A-Za-z0-9_]{3,25})\/?$/);
            const reserved = ['videos', 'directory', 'downloads', 'jobs', 'turbo', 'settings', 'subscriptions'];
            return m && !reserved.includes(m[1].toLowerCase()) ? { kind: 'twitch', sourceId: m[1].toLowerCase() } : null;
        }
        return null;
    }
    function newCode() {
        const bytes = new Uint32Array(6);
        (window.crypto || globalThis.crypto).getRandomValues(bytes);
        return Array.from(bytes, (n) => CODE_CHARS[n % CODE_CHARS.length]).join('');
    }

    // ---------- State ----------
    let section = null;
    let lobbyWrap = null;
    let roomsList = null;
    let roomWrap = null;
    let tabActive = false;
    let unsubRooms = null;
    let lobbyRooms = [];

    let room = null;          // the room we are in (data + id)
    let isHost = false;
    let unsubRoom = null;
    let unsubMsgs = null;
    let unsubMembers = null;
    let presenceTimer = null;
    let heartbeatTimer = null;
    let player = null;        // YouTube player
    let ytReady = false;
    let twitchFrame = null;
    let twitchSrc = '';
    let quietUntil = 0;       // ignore the host's own player events until this time
    let msgsFirstLoad = true;
    let roomToken = 0;        // changes on every join/leave so a slow player load cannot attach to the wrong room
    let wasPlaying = false;   // host: was the video playing when the tab was left
    let lastSendAt = 0;
    let ui = {};              // room UI elements

    // ---------- Styles for floating reactions ----------
    function ensureStyle() {
        if (document.getElementById('codmPartyStyle')) return;
        const style = document.createElement('style');
        style.id = 'codmPartyStyle';
        style.textContent = '@keyframes codmFloat { from { transform: translateY(0) scale(1); opacity: 1; } to { transform: translateY(-170px) scale(1.5); opacity: 0; } }';
        document.head.appendChild(style);
    }
    function floatEmoji(emoji) {
        if (!ui.overlay || !REACTIONS.includes(emoji)) return;
        const node = el('div', 'position:absolute; bottom:8px; font-size:28px; pointer-events:none; animation:codmFloat 2.2s ease-out forwards; left:' + (8 + Math.random() * 78) + '%;', emoji);
        ui.overlay.appendChild(node);
        setTimeout(() => node.remove(), 2400);
    }

    // ---------- YouTube ----------
    function loadYT() {
        return new Promise((resolve) => {
            if (window.YT && window.YT.Player) { resolve(); return; }
            const previous = window.onYouTubeIframeAPIReady;
            window.onYouTubeIframeAPIReady = () => { if (typeof previous === 'function') previous(); resolve(); };
            if (!document.getElementById('codmYtApi')) {
                const script = document.createElement('script');
                script.id = 'codmYtApi';
                script.src = 'https://www.youtube.com/iframe_api';
                document.head.appendChild(script);
            }
        });
    }

    function pushState() {
        if (!isHost || !player || !ytReady || !room || room.status !== 'open') return;
        let playing = false;
        let position = 0;
        try {
            const st = player.getPlayerState();
            playing = st === 1 || st === 3;
            position = Math.round(player.getCurrentTime() * 10) / 10;
        } catch { return; }
        getDb().collection('watchParties').doc(room.id)
            .update({ state: { playing, position }, lastActive: fv().serverTimestamp() })
            .catch((error) => console.error('Could not send playback state:', error));
    }

    function onYTState(event) {
        if (!isHost || Date.now() < quietUntil) return;
        if (event.data === 1 || event.data === 2) pushState();   // playing or paused (includes seeks while playing)
    }

    // Viewers copy the host: play/pause and jump when more than a couple of seconds off.
    function applyState() {
        if (isHost || !player || !ytReady || !room || !tabActive || room.status !== 'open') return;
        const state = room.state || {};
        const target = (Number(state.position) || 0) + (state.playing ? 0.4 : 0);
        try {
            const current = player.getCurrentTime();
            const st = player.getPlayerState();
            if (Math.abs(current - target) > DRIFT_LIMIT_S) player.seekTo(target, true);
            if (state.playing && st !== 1 && st !== 3) player.playVideo();
            if (!state.playing && st === 1) player.pauseVideo();
        } catch (error) { console.error('Sync failed:', error); }
    }

    async function createPlayer(token) {
        ui.media.replaceChildren();
        player = null;
        ytReady = false;
        twitchFrame = null;
        if (room.kind === 'twitch') {
            if (!/^[A-Za-z0-9_]{3,25}$/.test(room.sourceId || '')) { ui.media.appendChild(el('div', 'color:#94a3b8; padding:20px;', 'Stream unavailable.')); return; }
            const frame = document.createElement('iframe');
            twitchSrc = 'https://player.twitch.tv/?channel=' + encodeURIComponent(room.sourceId) +
                '&parent=' + encodeURIComponent(location.hostname || 'localhost') + '&autoplay=true&muted=false';
            frame.src = twitchSrc;
            frame.allowFullscreen = true;
            frame.style.cssText = 'position:absolute; inset:0; width:100%; height:100%; border:none;';
            ui.media.appendChild(frame);
            twitchFrame = frame;
            return;
        }
        if (!/^[A-Za-z0-9_-]{11}$/.test(room.sourceId || '')) { ui.media.appendChild(el('div', 'color:#94a3b8; padding:20px;', 'Video unavailable.')); return; }
        await loadYT();
        if (token !== roomToken || !room || !ui.media) return;   // left or switched rooms while the API was loading
        const holder = el('div');
        holder.id = 'codmPartyYT';
        holder.style.cssText = 'position:absolute; inset:0;';
        ui.media.appendChild(holder);
        player = new window.YT.Player('codmPartyYT', {
            videoId: room.sourceId,
            width: '100%',
            height: '100%',
            playerVars: { playsinline: 1, rel: 0, modestbranding: 1, controls: isHost ? 1 : 0, disablekb: isHost ? 0 : 1 },
            events: {
                onReady: () => {
                    ytReady = true;
                    if (!isHost) {
                        player.mute();                    // browsers only autoplay muted video
                        ui.unmute.style.display = 'inline-block';
                    }
                    applyState();
                },
                onStateChange: onYTState
            }
        });
    }

    // ---------- Room UI ----------
    function buildRoomUi() {
        ensureStyle();
        roomWrap.replaceChildren();
        ui = {};

        const bar = el('div', 'display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:8px; margin-bottom:8px;');
        ui.title = el('div', 'color:#f8fafc; font-weight:bold; overflow-wrap:anywhere;');
        const buttons = el('div', 'display:flex; gap:6px;');
        ui.endBtn = smallBtn('End party', '#ef4444', endParty);
        buttons.append(smallBtn('Leave', '#475569', () => leaveRoom(true)), ui.endBtn);
        bar.append(ui.title, buttons);
        roomWrap.appendChild(bar);

        ui.info = el('div', 'font-size:12px; color:#94a3b8; margin-bottom:8px;');
        roomWrap.appendChild(ui.info);

        ui.notice = el('div', 'display:none; background:#7f1d1d; color:#fecaca; padding:8px 10px; border-radius:8px; font-size:13px; margin-bottom:8px;');
        roomWrap.appendChild(ui.notice);

        const stage = el('div', 'position:relative;');
        ui.media = el('div', 'position:relative; width:100%; aspect-ratio:16/9; background:#000; border-radius:10px; overflow:hidden;');
        ui.overlay = el('div', 'position:absolute; inset:0; pointer-events:none; overflow:hidden; border-radius:10px;');
        ui.unmute = el('button', 'width:auto !important; display:none; position:absolute; top:8px; right:8px; left:auto; z-index:2; padding:7px 10px; border:none; border-radius:8px; background:#0ea5e9; color:#fff; font-weight:bold; cursor:pointer;', '🔊 Tap to unmute');
        ui.unmute.type = 'button';
        ui.unmute.addEventListener('click', () => {
            try { player.unMute(); player.setVolume(100); } catch { /* player not ready */ }
            ui.unmute.style.display = 'none';
        });
        stage.append(ui.media, ui.overlay, ui.unmute);
        roomWrap.appendChild(stage);

        const reactRow = el('div', 'display:flex; gap:6px; justify-content:center; margin:10px 0;');
        REACTIONS.forEach((emoji) => {
            const b = el('button', 'flex:1 1 0; width:auto !important; min-width:0; font-size:20px; padding:6px 10px; border-radius:10px; border:1px solid #334155; background:#1e293b; cursor:pointer;', emoji);
            b.type = 'button';
            b.addEventListener('click', () => sendReaction(emoji));
            reactRow.appendChild(b);
        });
        roomWrap.appendChild(reactRow);

        ui.chat = el('div', 'height:180px; overflow-y:auto; background:#0f172a; border:1px solid #334155; border-radius:10px; padding:8px; font-size:13px; color:#e2e8f0; margin-bottom:8px;');
        roomWrap.appendChild(ui.chat);

        const form = el('div', 'display:flex; gap:6px;');
        const input = el('input', 'flex:1 1 0; width:auto !important; min-width:0; padding:9px; border-radius:8px; border:1px solid #475569; background:#0f172a; color:#f8fafc;');
        input.placeholder = 'Say something...';
        input.maxLength = MAX_CHAT;
        const send = smallBtn('Send', '#22c55e', () => submitChat(input));
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitChat(input); } });
        form.append(input, send);
        roomWrap.appendChild(form);
    }

    function updateHeader() {
        if (!room || !ui.title) return;
        ui.title.textContent = '🎉 ' + (room.title || 'Watch party');
        ui.endBtn.style.display = isHost || isAdmin() ? 'inline-block' : 'none';
        const kindLabel = room.kind === 'twitch' ? 'Twitch live' : 'YouTube (synced)';
        ui.info.textContent = 'Host: ' + room.host + ' · ' + kindLabel + ' · Code: ' + room.code + (ui.watching ? ' · 👥 ' + ui.watching : '');
        if (room.status !== 'open') {
            ui.notice.textContent = 'This party has ended.';
            ui.notice.style.display = 'block';
        }
    }

    function renderChat(docs) {
        if (!ui.chat) return;
        const lines = docs.filter((d) => d.kind === 'chat').reverse();
        ui.chat.replaceChildren();
        lines.forEach((m) => {
            const line = el('div', 'margin-bottom:4px; overflow-wrap:anywhere;');
            line.appendChild(el('b', 'color:' + (m.user === room.host ? '#facc15' : '#38bdf8') + ';', m.user + ': '));
            line.appendChild(document.createTextNode(m.text || ''));
            ui.chat.appendChild(line);
        });
        ui.chat.scrollTop = ui.chat.scrollHeight;
    }

    // ---------- Chat and reactions ----------
    async function sendMessage(payload) {
        const db = getDb();
        const name = me();
        if (!db || !name || !room || room.status !== 'open') return false;
        if (Date.now() - lastSendAt < 900) return false;       // gentle rate limit
        if (await suspended()) return false;
        lastSendAt = Date.now();
        try {
            await db.collection('watchParties').doc(room.id).collection('messages')
                .add(Object.assign({ user: name, at: fv().serverTimestamp() }, payload));
            return true;
        } catch (error) {
            console.error('Message failed:', error);
            toast('Could not send that.');
            return false;
        }
    }
    async function submitChat(input) {
        const text = input.value.trim().slice(0, MAX_CHAT);
        if (!text) return;
        input.value = '';
        await sendMessage({ kind: 'chat', text });
    }
    async function sendReaction(emoji) {
        if (!REACTIONS.includes(emoji)) return;
        floatEmoji(emoji);
        await sendMessage({ kind: 'reaction', emoji });
    }

    // ---------- Joining, leaving, ending ----------
    function teardownRoom() {
        [unsubRoom, unsubMsgs, unsubMembers].forEach((u) => { if (typeof u === 'function') u(); });
        unsubRoom = unsubMsgs = unsubMembers = null;
        clearInterval(presenceTimer);
        clearInterval(heartbeatTimer);
        presenceTimer = heartbeatTimer = null;
        if (player) { try { player.destroy(); } catch { /* already gone */ } }
        player = null;
        ytReady = false;
        twitchFrame = null;
        twitchSrc = '';
    }

    async function leaveRoom(showLobby) {
        const db = getDb();
        const left = room;
        roomToken += 1;
        teardownRoom();
        room = null;
        isHost = false;
        if (db && left && me()) {
            db.collection('watchParties').doc(left.id).collection('members').doc(me()).delete().catch(() => {});
        }
        roomWrap.style.display = 'none';
        roomWrap.replaceChildren();
        ui = {};
        if (showLobby) {
            lobbyWrap.style.display = 'block';
            if (tabActive) startLobbyListener();
        }
    }

    async function endParty() {
        if (!room || !(isHost || isAdmin())) return;
        if (!confirm('End this party for everyone?')) return;
        try {
            await getDb().collection('watchParties').doc(room.id).update({ status: 'ended' });
        } catch (error) {
            console.error('End failed:', error);
            toast('Could not end the party.');
        }
    }

    function heartbeat() {
        if (!tabActive || !room || room.status !== 'open' || !isHost) return;
        if (room.kind === 'youtube') pushState();
        else getDb().collection('watchParties').doc(room.id).update({ lastActive: fv().serverTimestamp() }).catch(() => {});
    }
    function presence() {
        if (!room || !me()) return;
        getDb().collection('watchParties').doc(room.id).collection('members').doc(me())
            .set({ user: me(), lastSeen: fv().serverTimestamp() }).catch(() => {});
    }

    async function enterRoom(id) {
        const db = getDb();
        if (!db) { toast('Not connected.'); return; }
        if (await suspended()) return;
        let snap;
        try { snap = await db.collection('watchParties').doc(id).get(); }
        catch (error) { console.error('Join failed:', error); toast('Could not open that party.'); return; }
        if (!snap.exists || snap.data().status !== 'open') { toast('That party is not open anymore.'); return; }

        if (room) await leaveRoom(false);
        stopLobbyListener();
        lobbyWrap.style.display = 'none';
        roomWrap.style.display = 'block';
        room = Object.assign({ id }, snap.data());
        isHost = room.host === me();
        msgsFirstLoad = true;
        roomToken += 1;
        const token = roomToken;
        buildRoomUi();
        updateHeader();
        createPlayer(token).catch((error) => console.error('Player failed to start:', error));

        const ref = db.collection('watchParties').doc(id);
        unsubRoom = ref.onSnapshot((s) => {
            if (!s.exists) { if (ui.notice) { ui.notice.textContent = 'This party was removed.'; ui.notice.style.display = 'block'; } return; }
            room = Object.assign({ id }, s.data());
            isHost = room.host === me();
            updateHeader();
            if (room.status !== 'open') {
                if (player) { try { player.pauseVideo(); } catch { /* ignore */ } }
                return;
            }
            if (!s.metadata.hasPendingWrites) applyState();
        }, (error) => console.error('Room listener error:', error));

        unsubMsgs = ref.collection('messages').orderBy('at', 'desc').limit(60).onSnapshot((s) => {
            const docs = s.docs.map((d) => d.data());
            renderChat(docs);
            if (!msgsFirstLoad) {
                s.docChanges().forEach((change) => {
                    if (change.type !== 'added') return;
                    const m = change.doc.data();
                    if (m.kind === 'reaction' && m.user !== me()) floatEmoji(m.emoji);
                });
            }
            msgsFirstLoad = false;
        }, (error) => console.error('Chat listener error:', error));

        unsubMembers = ref.collection('members').limit(50).onSnapshot((s) => {
            const now = Date.now();
            ui.watching = s.docs.filter((d) => now - millis(d.data().lastSeen) < PRESENCE_TTL_MS || !d.data().lastSeen).length;
            updateHeader();
        }, (error) => console.error('Members listener error:', error));

        presence();
        presenceTimer = setInterval(presence, PRESENCE_MS);
        heartbeatTimer = setInterval(heartbeat, room.kind === 'youtube' ? YT_HEARTBEAT_MS : TWITCH_HEARTBEAT_MS);
    }

    // ---------- Lobby ----------
    async function createRoom(source, title) {
        const db = getDb();
        const name = me();
        if (!db || !name) { toast('Log in first.'); return; }
        if (await suspended()) return;
        if (!isAdmin()) {
            const last = Number(localStorage.getItem('codm_last_party_at') || 0);
            if (Date.now() - last < CREATE_COOLDOWN_MS) { toast('Please wait a few minutes before starting another party.'); return; }
        }
        try {
            let code = '';
            for (let i = 0; i < 4 && !code; i++) {
                const candidate = newCode();
                const clash = await db.collection('watchParties').where('code', '==', candidate).limit(1).get();
                if (clash.empty) code = candidate;
            }
            if (!code) { toast('Could not make a room code. Try again.'); return; }
            const ref = await db.collection('watchParties').add({
                title, host: name, code,
                kind: source.kind, sourceId: source.sourceId,
                status: 'open',
                state: { playing: false, position: 0 },
                createdAt: fv().serverTimestamp(),
                lastActive: fv().serverTimestamp()
            });
            if (!isAdmin()) localStorage.setItem('codm_last_party_at', String(Date.now()));
            await enterRoom(ref.id);
        } catch (error) {
            console.error('Create party failed:', error);
            toast('Could not start the party.');
        }
    }

    async function joinByCode(rawCode) {
        const code = String(rawCode).trim().toUpperCase();
        if (!/^[A-Z0-9]{6}$/.test(code)) { toast('Enter the 6-letter code.'); return; }
        try {
            const snap = await getDb().collection('watchParties').where('code', '==', code).limit(1).get();
            if (snap.empty) { toast('No party with that code.'); return; }
            await enterRoom(snap.docs[0].id);
        } catch (error) {
            console.error('Join by code failed:', error);
            toast('Could not find that party.');
        }
    }

    function renderRooms() {
        if (!roomsList) return;
        roomsList.replaceChildren();
        const now = Date.now();
        const open = lobbyRooms.filter((r) => r.status === 'open' && now - (millis(r.lastActive) || millis(r.createdAt) || now) < ROOM_FRESH_MS);
        if (!open.length) { roomsList.appendChild(el('p', 'color:#94a3b8; font-size:13px; margin:0;', 'No open parties right now.')); return; }
        open.forEach((r) => {
            const row = el('div', 'display:flex; justify-content:space-between; align-items:center; gap:8px; background:#1e293b; border:1px solid #334155; border-radius:10px; padding:10px; margin-bottom:8px;');
            const info = el('div', 'min-width:0;');
            info.appendChild(el('div', 'color:#f8fafc; font-weight:bold; overflow-wrap:anywhere;', r.title || 'Watch party'));
            info.appendChild(el('div', 'font-size:11px; color:#94a3b8;', 'Host: ' + r.host + ' · ' + (r.kind === 'twitch' ? 'Twitch live' : 'YouTube')));
            row.appendChild(info);
            row.appendChild(smallBtn(r.host === me() ? 'Rejoin' : 'Join', '#0ea5e9', () => enterRoom(r.id)));
            roomsList.appendChild(row);
        });
    }

    function startLobbyListener() {
        if (unsubRooms || room) return;
        const db = getDb();
        if (!db) return;
        unsubRooms = db.collection('watchParties').orderBy('createdAt', 'desc').limit(15).onSnapshot((snap) => {
            lobbyRooms = snap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
            renderRooms();
        }, (error) => console.error('Rooms listener error:', error));
    }
    function stopLobbyListener() {
        if (typeof unsubRooms === 'function') unsubRooms();
        unsubRooms = null;
    }

    function buildLobby() {
        lobbyWrap.replaceChildren();
        const css = 'width:100%; box-sizing:border-box; padding:9px; margin-bottom:6px; border-radius:8px; border:1px solid #475569; background:#0f172a; color:#f8fafc;';

        const create = el('div', 'background:#1e293b; padding:12px; border-radius:12px; margin-bottom:12px;');
        create.appendChild(el('div', 'color:#f8fafc; font-weight:bold; margin-bottom:8px;', 'Start a party'));
        const title = el('input', css);
        title.placeholder = 'Party name, e.g. Ranked night';
        title.maxLength = MAX_TITLE;
        const link = el('input', css);
        link.placeholder = 'YouTube link or live Twitch channel link';
        const start = smallBtn('Start party', '#22c55e', async () => {
            const name = title.value.trim() || 'Watch party';
            const source = parseSource(link.value);
            if (!source) { toast('Use an https YouTube link, or a live Twitch channel link like twitch.tv/name.'); return; }
            start.disabled = true;
            await createRoom(source, name.slice(0, MAX_TITLE));
            start.disabled = false;
            link.value = '';
        });
        start.style.width = '100%';
        create.append(title, link, start);
        lobbyWrap.appendChild(create);

        const join = el('div', 'display:flex; gap:6px; margin-bottom:14px;');
        const code = el('input', css + ' margin-bottom:0; flex:1; text-transform:uppercase;');
        code.placeholder = 'Room code';
        code.maxLength = 6;
        join.append(code, smallBtn('Join', '#0ea5e9', () => joinByCode(code.value)));
        lobbyWrap.appendChild(join);

        lobbyWrap.appendChild(el('div', 'color:#f8fafc; font-weight:bold; margin-bottom:8px;', 'Open parties'));
        roomsList = el('div');
        lobbyWrap.appendChild(roomsList);
        renderRooms();
    }

    // ---------- Tab handling ----------
    function mount() {
        if (section) return true;
        const anchor = document.getElementById('clipsSection') || document.getElementById('arcadeSection');
        if (!anchor || !anchor.parentElement) return false;

        section = document.getElementById('partySection');
        if (!section) {
            section = el('div');
            section.id = 'partySection';
            section.className = 'app-section';
            section.style.display = 'none';
            anchor.insertAdjacentElement('afterend', section);
        }
        section.replaceChildren();
        section.appendChild(el('h4', 'color:#ff4655; margin-bottom:6px;', '🎉 Watch Party'));
        section.appendChild(el('p', 'color:#94a3b8; font-size:13px; margin:0 0 12px;', 'Watch a YouTube video or a live Twitch stream together, with live chat and reactions.'));
        lobbyWrap = el('div');
        roomWrap = el('div', 'display:none;');
        section.append(lobbyWrap, roomWrap);
        buildLobby();

        if (!document.getElementById('partyNavBtn')) {
            const prev = document.getElementById('clipsNavBtn') || document.querySelector('.bottom-nav .nav-btn[onclick*="arcadeSection"]');
            if (prev) {
                const btn = el('button', '', '🎉 Party');
                btn.type = 'button';
                btn.id = 'partyNavBtn';
                btn.className = 'nav-btn';
                btn.addEventListener('click', (e) => window.switchTab('partySection', e));
                prev.insertAdjacentElement('afterend', btn);
            }
        }
        return true;
    }

    // Leaving the tab silences the local player (without telling the room), coming back resumes it.
    function suspend() {
        quietUntil = Date.now() + 2000;
        wasPlaying = false;
        if (player && ytReady) {
            try { wasPlaying = player.getPlayerState() === 1; player.pauseVideo(); } catch { /* ignore */ }
        }
        if (twitchFrame) twitchFrame.src = 'about:blank';
        stopLobbyListener();
    }
    function resume() {
        if (twitchFrame && twitchSrc) twitchFrame.src = twitchSrc;
        if (room && isHost && wasPlaying && player && ytReady) {
            quietUntil = Date.now() + 2000;       // do not tell the room about our own resume
            try { player.playVideo(); } catch { /* ignore */ }
            wasPlaying = false;
        } else if (room) applyState();
        else startLobbyListener();
    }

    // switchTab calls this with the name of every tab that opens.
    function onTab(tabKey) {
        if (!mount()) return;
        if (tabKey === 'party') {
            if (!me()) { toast('Log in to join a watch party.'); }
            tabActive = true;
            resume();
        } else if (tabActive) {
            tabActive = false;
            suspend();
        }
    }

    function init() { mount(); }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();

    window.CodmParty = { onTab, parseSource };
})();

// =====================================================================
// PHONE (SMS) VERIFICATION AT SIGN-UP
// Paste at the END of script.js. The updated script also has two small hooks
// inside codmWorkerLogin() that call window.CodmPhone.afterLogin().
//
// How it works:
//   1. A new account is created with its PIN (your existing Worker flow).
//   2. The app is now signed in to Firebase Auth as that username.
//   3. This module asks for a phone number, Firebase texts a 6-digit code,
//      and user.linkWithPhoneNumber() links the number to the account.
//   4. Firebase refuses a number that is already linked to another account
//      ("auth/credential-already-in-use"), so one number = one account.
//   5. Only the last 4 digits and a verified flag are saved in Firestore.
//      The full number stays in Firebase Authentication.
//
// Firebase console setup (Authentication):
//   - Sign-in method: enable "Phone".
//   - Settings > Authorized domains: add your site (officialcodmcinema.nekoweb.org).
//   - Phone needs the Blaze plan. While testing, add "Phone numbers for testing"
//     (fixed number + code, no SMS sent and no cost).
//   - Settings > SMS region policy: allow the Philippines (+63) and any other
//     countries you want, so bots in other regions cannot run up your SMS bill.
// =====================================================================
(function () {
    'use strict';

    // 'off'      = never ask
    // 'optional' = ask at sign-up, user may tap "Skip for now"  (safe default while testing)
    // 'required' = new accounts must verify; unverified new accounts are asked again at every login
    const PHONE_MODE = 'optional';
    const DEFAULT_COUNTRY = '+63';     // numbers typed like 0917... become +63917...
    const RESEND_SECONDS = 30;

    // ---------- Helpers ----------
    function getDb() { return window.firebase && window.firebase.firestore ? window.firebase.firestore() : null; }
    function me() { return (localStorage.getItem('codm_username') || '').trim(); }
    function toast(message) {
        if (typeof showWelcomeToast === 'function') showWelcomeToast(message);
        else alert(message);
    }
    function el(tag, css, text) {
        const node = document.createElement(tag);
        if (css) node.style.cssText = css;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function normalizePhone(raw) {
        let s = String(raw || '').replace(/[\s().-]/g, '');
        if (DEFAULT_COUNTRY === '+63') {
            if (/^0\d{10}$/.test(s)) s = '+63' + s.slice(1);      // 09171234567
            else if (/^9\d{9}$/.test(s)) s = '+63' + s;           // 9171234567
            else if (/^63\d{10}$/.test(s)) s = '+' + s;           // 639171234567
        }
        return /^\+[1-9]\d{7,14}$/.test(s) ? s : null;
    }

    function errorText(error) {
        const code = (error && error.code) || '';
        const map = {
            'auth/invalid-phone-number': 'That phone number does not look right. Try 0917 123 4567 or +63 917 123 4567.',
            'auth/missing-phone-number': 'Enter your phone number first.',
            'auth/too-many-requests': 'Too many tries. Please wait a while and try again.',
            'auth/quota-exceeded': 'SMS limit reached for now. Please try again later.',
            'auth/captcha-check-failed': 'The security check failed. Please try again.',
            'auth/credential-already-in-use': 'That number is already linked to another CodmCinema account.',
            'auth/phone-number-already-exists': 'That number is already linked to another CodmCinema account.',
            'auth/invalid-verification-code': 'That code is not right. Check it and try again.',
            'auth/code-expired': 'That code expired. Tap "Resend code" to get a new one.',
            'auth/operation-not-allowed': 'Phone verification is not turned on for this region or project yet.',
            'auth/unauthorized-domain': 'This website address is not allowed for phone verification yet.',
            'auth/billing-not-enabled': 'Phone verification is not available yet (billing is not enabled).',
            'auth/network-request-failed': 'No connection. Check your internet and try again.'
        };
        return map[code] || ('Could not verify the phone: ' + ((error && error.message) || 'unknown error'));
    }

    async function markVerified(name, phone) {
        const db = getDb();
        if (!db || !name) return;
        const FV = window.firebase.firestore.FieldValue;
        try {
            await db.collection('users').doc(name).set({
                phoneVerified: true,
                phoneLast4: String(phone || '').slice(-4),
                phoneVerifiedAt: FV.serverTimestamp(),
                needsPhone: FV.delete()
            }, { merge: true });
        } catch (error) {
            console.error('Could not save phone status:', error);
        }
    }

    // ---------- The verification popup. Resolves true when the phone got linked. ----------
    function runVerifyModal(name, allowSkip) {
        return new Promise((resolve) => {
            let confirmation = null;
            let verifier = null;
            let pendingPhone = '';
            let timer = null;

            const overlay = el('div', 'position:fixed; inset:0; z-index:100020; background:rgba(0,0,0,.8); display:flex; align-items:center; justify-content:center; padding:16px; box-sizing:border-box;');
            const box = el('div', 'background:#1e293b; color:#f8fafc; width:100%; max-width:380px; border-radius:14px; padding:18px; box-sizing:border-box; max-height:92vh; overflow:auto;');
            overlay.appendChild(box);

            box.appendChild(el('h3', 'margin:0 0 6px;', '📱 Verify your phone'));
            box.appendChild(el('p', 'margin:0 0 12px; color:#94a3b8; font-size:13px;', 'We will text you a 6-digit code. Each phone number can be linked to one account. Message and data rates may apply.'));

            const fieldCss = 'width:100%; box-sizing:border-box; padding:11px; margin:0 0 10px; border-radius:8px; border:1px solid #475569; background:#0f172a; color:#f8fafc; font-size:15px;';
            const btnCss = 'width:100%; box-sizing:border-box; margin:0 0 8px; padding:11px; border:none; border-radius:8px; color:#fff; font-weight:bold; font-size:14px; cursor:pointer;';

            const phoneInput = el('input', fieldCss);
            phoneInput.type = 'tel';
            phoneInput.setAttribute('inputmode', 'tel');
            phoneInput.autocomplete = 'tel';
            phoneInput.placeholder = 'Phone number, e.g. 0917 123 4567';
            const sendBtn = el('button', btnCss + ' background:#0ea5e9;', 'Send code');
            sendBtn.type = 'button';

            const codeInput = el('input', fieldCss + ' letter-spacing:6px; text-align:center; display:none;');
            codeInput.type = 'text';
            codeInput.setAttribute('inputmode', 'numeric');
            codeInput.autocomplete = 'one-time-code';
            codeInput.maxLength = 6;
            codeInput.placeholder = '000000';
            const verifyBtn = el('button', btnCss + ' background:#22c55e; display:none;', 'Verify');
            verifyBtn.type = 'button';
            const resendBtn = el('button', btnCss + ' background:#334155; display:none;', 'Resend code');
            resendBtn.type = 'button';

            const message = el('div', 'min-height:18px; margin:0 0 10px; font-size:13px; color:#fbbf24; overflow-wrap:anywhere;');
            const skipBtn = el('button', btnCss + ' background:transparent; border:1px solid #475569; margin-bottom:0;', allowSkip ? 'Skip for now' : 'Cancel');
            skipBtn.type = 'button';
            const recaptchaHost = el('div');

            box.append(phoneInput, sendBtn, codeInput, verifyBtn, resendBtn, message, skipBtn, recaptchaHost);
            document.body.appendChild(overlay);

            function say(text, good) { message.textContent = text || ''; message.style.color = good ? '#4ade80' : '#fbbf24'; }
            function busy(on) { [sendBtn, verifyBtn, resendBtn].forEach((b) => { b.disabled = on; b.style.opacity = on ? '.6' : '1'; }); }
            function finish(ok) {
                clearInterval(timer);
                try { if (verifier) verifier.clear(); } catch { /* already cleared */ }
                overlay.remove();
                resolve(ok);
            }
            function startCountdown() {
                let left = RESEND_SECONDS;
                resendBtn.disabled = true;
                clearInterval(timer);
                timer = setInterval(() => {
                    left -= 1;
                    resendBtn.textContent = left > 0 ? 'Resend code (' + left + 's)' : 'Resend code';
                    if (left <= 0) { clearInterval(timer); resendBtn.disabled = false; }
                }, 1000);
                resendBtn.textContent = 'Resend code (' + left + 's)';
            }

            async function sendCode() {
                const phone = normalizePhone(phoneInput.value);
                if (!phone) { say('Enter a valid number, e.g. 0917 123 4567 or +63 917 123 4567.'); return; }
                busy(true);
                say('');
                try {
                    if (typeof codmEnsureAuthSdk === 'function') await codmEnsureAuthSdk();
                    const auth = window.firebase.auth();
                    const user = auth.currentUser;
                    if (!user) { say('Your secure session is not ready yet. Close and reopen the app, then try again.'); return; }
                    try { if (verifier) verifier.clear(); } catch { /* ignore */ }
                    recaptchaHost.replaceChildren();
                    const holder = document.createElement('div');
                    recaptchaHost.appendChild(holder);
                    verifier = new window.firebase.auth.RecaptchaVerifier(holder, { size: 'invisible' });
                    confirmation = await user.linkWithPhoneNumber(phone, verifier);
                    pendingPhone = phone;
                    phoneInput.disabled = true;
                    sendBtn.style.display = 'none';
                    codeInput.style.display = 'block';
                    verifyBtn.style.display = 'block';
                    resendBtn.style.display = 'block';
                    startCountdown();
                    say('Code sent to ' + phone + '.', true);
                    codeInput.focus();
                } catch (error) {
                    console.error('Send code failed:', error && error.code, error);
                    if (error && error.code === 'auth/provider-already-linked') {
                        const linked = window.firebase.auth().currentUser;
                        await markVerified(name, (linked && linked.phoneNumber) || '');
                        toast('This account already has a verified phone.');
                        finish(true);
                        return;
                    }
                    say(errorText(error));
                    try { if (verifier) verifier.clear(); } catch { /* ignore */ }
                    verifier = null;
                } finally {
                    busy(false);
                    if (confirmation && resendBtn.textContent.indexOf('(') !== -1) resendBtn.disabled = true;
                }
            }

            async function verifyCode() {
                const code = codeInput.value.trim();
                if (!/^\d{6}$/.test(code)) { say('Enter the 6-digit code.'); return; }
                if (!confirmation) { say('Request a code first.'); return; }
                busy(true);
                try {
                    await confirmation.confirm(code);
                    await markVerified(name, pendingPhone);
                    toast('Phone verified!');
                    finish(true);
                } catch (error) {
                    console.error('Verify failed:', error && error.code, error);
                    say(errorText(error));
                    busy(false);
                    if (resendBtn.textContent.indexOf('(') !== -1) resendBtn.disabled = true;
                }
            }

            sendBtn.addEventListener('click', sendCode);
            resendBtn.addEventListener('click', () => {
                phoneInput.disabled = false;
                confirmation = null;
                codeInput.value = '';
                sendCode();
            });
            verifyBtn.addEventListener('click', verifyCode);
            codeInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); verifyCode(); } });
            phoneInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); sendCode(); } });
            skipBtn.addEventListener('click', () => finish(false));
            phoneInput.focus();
        });
    }

    // ---------- Called from codmWorkerLogin() right after the Firebase sign-in ----------
    // Returns true when login may continue, false when it must stop.
    async function afterLogin(name, info) {
        info = info || {};
        if (PHONE_MODE === 'off') return true;
        const required = PHONE_MODE === 'required';
        const userData = info.userData || {};
        if (userData.phoneVerified === true) return true;

        const needs = info.isNew === true || (required && userData.needsPhone === true);
        if (!needs) return true;

        if (required && info.isNew === true) {
            // Remember that this account still owes a verification, even if the app is closed now.
            try {
                await getDb().collection('users').doc(name).set({ needsPhone: true }, { merge: true });
            } catch (error) { console.error('Could not flag the account:', error); }
        }

        const ok = await runVerifyModal(name, !required);
        if (!ok && required) {
            try { await window.firebase.auth().signOut(); } catch { /* ignore */ }
            alert('Phone verification is needed to use this account. Log in again to finish it.');
            return false;
        }
        return true;
    }

    // ---------- Settings button for existing accounts ----------
    async function refreshSettingsButton() {
        if (PHONE_MODE === 'off') return;
        const anchor = document.querySelector('button[onclick*="manualCheckForUpdates"]');
        const name = me();
        let btn = document.getElementById('codmPhoneBtn');
        if (!anchor || !name) { if (btn) btn.style.display = 'none'; return; }
        if (!btn) {
            btn = el('button', 'background:#0ea5e9; margin-bottom:10px;', '📱 Verify phone number');
            btn.id = 'codmPhoneBtn';
            btn.type = 'button';
            btn.addEventListener('click', async () => {
                const ok = await runVerifyModal(me(), true);
                if (ok) refreshSettingsButton();
            });
            anchor.insertAdjacentElement('beforebegin', btn);
        }
        btn.style.display = '';
        try {
            const snap = await getDb().collection('users').doc(name).get();
            const data = snap.exists ? snap.data() : {};
            if (data.phoneVerified === true) {
                btn.textContent = '✅ Phone verified' + (data.phoneLast4 ? ' (••' + data.phoneLast4 + ')' : '');
                btn.disabled = true;
            } else {
                btn.textContent = '📱 Verify phone number';
                btn.disabled = false;
            }
        } catch { /* offline: keep the current label */ }
    }

    function init() {
        refreshSettingsButton();
        setInterval(refreshSettingsButton, 15000);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();

    window.CodmPhone = { afterLogin, open: () => runVerifyModal(me(), true), normalizePhone, errorText, mode: PHONE_MODE };
})();


// =====================================================================
// v1.4.0 UPGRADE: FEED SEARCH & TAG FILTERS + DAILY CHECK-IN STREAK
// =====================================================================
(function () {
    'use strict';

    // ---------- 1. Home Feed Search & Tag Filters ----------
    window.__codmActiveFeedTag = 'all';

    function initFeedFilters() {
        const searchInput = document.getElementById('feedSearchInput');
        const chipContainer = document.getElementById('feedTagChips');
        if (!searchInput && !chipContainer) return;

        if (searchInput && searchInput.dataset.bound !== '1') {
            searchInput.dataset.bound = '1';
            searchInput.addEventListener('input', () => {
                if (typeof loadGlobalVideoFeed === 'function') loadGlobalVideoFeed();
            });
        }
        if (chipContainer && chipContainer.dataset.bound !== '1') {
            chipContainer.dataset.bound = '1';
            chipContainer.querySelectorAll('.feed-tag-btn').forEach((btn) => {
                btn.addEventListener('click', () => {
                    chipContainer.querySelectorAll('.feed-tag-btn').forEach((b) => b.classList.remove('active'));
                    btn.classList.add('active');
                    window.__codmActiveFeedTag = btn.dataset.tag || 'all';
                    if (typeof loadGlobalVideoFeed === 'function') loadGlobalVideoFeed();
                });
            });
        }
    }

    // ---------- 2. Daily Check-In Streak ----------
    function localDateKey(offsetDays = 0) {
        const d = new Date(Date.now() + offsetDays * 86400000);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    }

    function me() {
        return (localStorage.getItem('codm_username') || '').trim();
    }

    function loadLocalStreak(user) {
        try {
            return JSON.parse(localStorage.getItem('codm_streak_' + user) || 'null');
        } catch {
            return null;
        }
    }

    function saveLocalStreak(user, data) {
        try {
            localStorage.setItem('codm_streak_' + user, JSON.stringify(data));
        } catch { /* ignore */ }
    }

    async function syncAndRenderStreak() {
        const card = document.getElementById('dailyStreakCard');
        const user = me();
        if (!card) return;
        if (!user) {
            card.style.display = 'none';
            return;
        }
        card.style.display = 'block';

        let streak = loadLocalStreak(user) || { count: 0, best: 0, lastDate: '' };
        const db = window.firebase && window.firebase.firestore ? window.firebase.firestore() : null;
        if (db && !window.__codmOffline) {
            try {
                const snap = await db.collection('users').doc(user).get();
                if (snap.exists && snap.data().streak) {
                    streak = snap.data().streak;
                    saveLocalStreak(user, streak);
                }
            } catch (err) {
                console.warn('Could not load streak:', err);
            }
        }

        renderStreakCard(card, user, streak);
    }

    function renderStreakCard(card, user, streak) {
        const today = localDateKey(0);
        const yesterday = localDateKey(-1);
        const checkedToday = streak.lastDate === today;
        const activeCount = (streak.lastDate === today || streak.lastDate === yesterday) ? (Number(streak.count) || 0) : 0;
        const bestCount = Math.max(Number(streak.best) || 0, activeCount);
        const cycleDay = activeCount === 0 ? 0 : ((activeCount - 1) % 7) + 1;

        card.replaceChildren();

        const header = document.createElement('div');
        header.className = 'streak-header';
        const title = document.createElement('div');
        title.className = 'streak-title';
        title.textContent = `🔥 Daily Check-In Streak: ${activeCount} day${activeCount === 1 ? '' : 's'}`;
        const best = document.createElement('span');
        best.className = 'streak-best';
        best.textContent = `Best: ${bestCount}d`;
        header.append(title, best);

        const dots = document.createElement('div');
        dots.className = 'streak-dots';
        for (let i = 1; i <= 7; i++) {
            const dot = document.createElement('span');
            dot.className = 'streak-dot' + (i <= cycleDay ? ' is-done' : '');
            dot.textContent = i === 7 ? '🏆' : `D${i}`;
            dots.appendChild(dot);
        }

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'streak-btn';
        btn.disabled = checkedToday;
        btn.textContent = checkedToday ? '✅ Checked In Today' : '🔥 Claim Daily Check-In';
        btn.addEventListener('click', () => claimDailyStreak(card, user));

        card.append(header, dots, btn);
    }

    async function claimDailyStreak(card, user) {
        const today = localDateKey(0);
        const yesterday = localDateKey(-1);
        const current = loadLocalStreak(user) || { count: 0, best: 0, lastDate: '' };
        if (current.lastDate === today) return;

        const nextCount = current.lastDate === yesterday ? (Number(current.count) || 0) + 1 : 1;
        const nextBest = Math.max(Number(current.best) || 0, nextCount);
        const updated = { count: nextCount, best: nextBest, lastDate: today };

        saveLocalStreak(user, updated);
        renderStreakCard(card, user, updated);

        const db = window.firebase && window.firebase.firestore ? window.firebase.firestore() : null;
        if (db && !window.__codmOffline) {
            try {
                const payload = { streak: updated };
                const FV = window.firebase.firestore.FieldValue;
                if (nextCount >= 7) payload.badges = FV.arrayUnion('streak_7');
                if (nextCount >= 30) payload.badges = FV.arrayUnion('streak_30');
                await db.collection('users').doc(user).set(payload, { merge: true });
            } catch (err) {
                console.warn('Could not save streak to Firestore:', err);
            }
        }

        if (typeof showWelcomeToast === 'function') {
            showWelcomeToast(`🔥 ${nextCount}-day streak claimed!`);
        }
    }

    window.addEventListener('DOMContentLoaded', () => {
        initFeedFilters();
        syncAndRenderStreak();
    });

    let lastStreakUser = '';
    window.addEventListener('codm:auth-change', () => {
        lastStreakUser = me();
        syncAndRenderStreak();
    });
    setInterval(() => {
        const u = me();
        if (u !== lastStreakUser) {
            lastStreakUser = u;
            syncAndRenderStreak();
        }
    }, 15000);
})();


// =====================================================================
// v1.5.0 UPGRADE: CREATOR FOLLOW + GUNSMITH & SENSITIVITY HUB
// =====================================================================
(function () {
    'use strict';

    window.__codmFeedSource = 'global';
    window.__codmFollowing = [];

    function getDb() {
        return window.firebase && window.firebase.firestore ? window.firebase.firestore() : null;
    }
    function me() {
        return (localStorage.getItem('codm_username') || '').trim();
    }
    function isAdmin() {
        return typeof isAdminUser === 'function' && isAdminUser();
    }
    function toast(msg) {
        if (typeof showWelcomeToast === 'function') showWelcomeToast(msg);
        else alert(msg);
    }
    function el(tag, css, text) {
        const node = document.createElement(tag);
        if (css) node.style.cssText = css;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    // ---------- 1. Creator Follow System ----------
    function loadLocalFollowing(user) {
        try {
            const arr = JSON.parse(localStorage.getItem('codm_following_' + user) || '[]');
            return Array.isArray(arr) ? arr : [];
        } catch {
            return [];
        }
    }

    function saveLocalFollowing(user, list) {
        try {
            localStorage.setItem('codm_following_' + user, JSON.stringify(list));
        } catch { /* ignore */ }
    }

    function refreshAllFollowButtons() {
        const current = me();
        document.querySelectorAll('.follow-creator-btn').forEach((btn) => {
            const creator = btn.dataset.creator || '';
            if (!creator || !current || creator === current) {
                btn.style.display = 'none';
                return;
            }
            const isFollowing = window.__codmFollowing.includes(creator);
            btn.style.display = 'inline-flex';
            btn.textContent = isFollowing ? '✓ Following' : '+ Follow';
            btn.classList.toggle('is-following', isFollowing);
        });
    }

    async function toggleFollow(creator) {
        const user = me();
        if (!user) { toast('Please log in to follow creators.'); return; }
        if (!creator || creator === user) return;

        const currentlyFollowing = window.__codmFollowing.includes(creator);
        if (currentlyFollowing) {
            window.__codmFollowing = window.__codmFollowing.filter((u) => u !== creator);
        } else {
            window.__codmFollowing = [...window.__codmFollowing, creator];
        }
        saveLocalFollowing(user, window.__codmFollowing);
        refreshAllFollowButtons();

        const db = getDb();
        if (db && !window.__codmOffline) {
            try {
                const FV = window.firebase.firestore.FieldValue;
                await db.collection('users').doc(user).set({
                    following: currentlyFollowing ? FV.arrayRemove(creator) : FV.arrayUnion(creator)
                }, { merge: true });
            } catch (err) {
                console.warn('Could not sync following list:', err);
            }
        }

        toast(currentlyFollowing ? `Unfollowed ${creator}` : `Following ${creator}!`);
        if (window.__codmFeedSource === 'following' && typeof loadGlobalVideoFeed === 'function') {
            loadGlobalVideoFeed();
        }
    }

    function bindButton(btn, creator) {
        if (!btn) return;
        btn.dataset.creator = creator || '';
        if (btn.dataset.followBound !== '1') {
            btn.dataset.followBound = '1';
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                toggleFollow(btn.dataset.creator);
            });
        }
        refreshAllFollowButtons();
    }

    let watchedFollowUser = '';
    async function syncFollowing() {
        const user = me();
        if (user === watchedFollowUser) return;
        watchedFollowUser = user;
        if (!user) {
            window.__codmFollowing = [];
            refreshAllFollowButtons();
            return;
        }
        window.__codmFollowing = loadLocalFollowing(user);
        refreshAllFollowButtons();

        const db = getDb();
        if (db && !window.__codmOffline) {
            try {
                const snap = await db.collection('users').doc(user).get();
                if (snap.exists && Array.isArray(snap.data().following)) {
                    window.__codmFollowing = snap.data().following;
                    saveLocalFollowing(user, window.__codmFollowing);
                    refreshAllFollowButtons();
                }
            } catch (err) {
                console.warn('Could not fetch following list:', err);
            }
        }
    }

    function initFeedSourceTabs() {
        const tabs = document.getElementById('feedSourceTabs');
        if (!tabs || tabs.dataset.bound === '1') return;
        tabs.dataset.bound = '1';
        tabs.querySelectorAll('.feed-source-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                tabs.querySelectorAll('.feed-source-btn').forEach((b) => b.classList.remove('active'));
                btn.classList.add('active');
                window.__codmFeedSource = btn.dataset.source || 'global';
                if (typeof loadGlobalVideoFeed === 'function') loadGlobalVideoFeed();
            });
        });
    }

    window.CodmFollow = { bindButton, toggleFollow, refreshAllFollowButtons };

    // ---------- 2. CODM Gunsmith & Sensitivity Hub ----------
    let gsSection = null;
    let gsFormWrap = null;
    let gsListWrap = null;
    let gsFilter = 'all';
    let gsQuery = '';
    let gsSort = 'newest';
    let gsBoardWrap = null;
    const GS_COPIES_KEY = 'codm_gs_copies_v1';
    function loadGsCopies() {
        try { return JSON.parse(localStorage.getItem(GS_COPIES_KEY) || '{}') || {}; } catch { return {}; }
    }
    function incGsCopy(id) {
        if (!id) return 0;
        const map = loadGsCopies();
        map[id] = Number(map[id] || 0) + 1;
        try { localStorage.setItem(GS_COPIES_KEY, JSON.stringify(map)); } catch { /* ignore */ }
        return map[id];
    }
    function renderGsLeaderboard() {
        if (!gsBoardWrap) return;
        gsBoardWrap.replaceChildren();
        const stats = {};
        const copies = loadGsCopies();
        gsItems.forEach((item) => {
            const u = item.user || 'Player';
            if (!stats[u]) stats[u] = { user: u, builds: 0, likes: 0, copies: 0 };
            stats[u].builds += 1;
            stats[u].likes += Array.isArray(item.likes) ? item.likes.length : 0;
            stats[u].copies += Number(copies[item.id] || 0);
        });
        const ranked = Object.values(stats)
            .sort((a, b) => (b.likes * 3 + b.builds * 2 + b.copies) - (a.likes * 3 + a.builds * 2 + a.copies))
            .slice(0, 5);
        if (!ranked.length) {
            gsBoardWrap.style.display = 'none';
            return;
        }
        gsBoardWrap.style.display = 'block';
        gsBoardWrap.appendChild(el('div', 'font-size:12px; font-weight:800; color:#fbbf24; text-transform:uppercase; letter-spacing:0.06em; margin-bottom:8px;', '🏆 Top Gunsmith Builders'));
        ranked.forEach((r, idx) => {
            const row = el('div', 'display:flex; justify-content:space-between; align-items:center; gap:8px; background:#0f172a; border:1px solid #334155; border-radius:8px; padding:7px 10px; margin-bottom:6px; cursor:pointer; font-size:12px; color:#f8fafc;');
            const left = el('span', 'font-weight:700;', `${idx + 1}. ${r.user}`);
            const right = el('span', 'color:#94a3b8; font-size:11px;', `${r.builds} builds · ❤️ ${r.likes} · 📋 ${r.copies}`);
            row.append(left, right);
            row.addEventListener('click', () => {
                if (window.CodmCreatorPopup) window.CodmCreatorPopup.open(r.user);
            });
            gsBoardWrap.appendChild(row);
        });
    }
    let gsItems = [];
    window.__codmGsItems = gsItems;
    let gsUnsub = null;

    const GS_FILTERS = [
        { id: 'all', label: 'All' },
        { id: 'S11', label: '❄️ S11 Meta' },
        { id: 'gunsmith', label: '🔫 Gunsmith' },
        { id: 'sensitivity', label: '🎯 Sensitivity' },
        { id: 'MP', label: 'MP' },
        { id: 'BR', label: 'BR' }
    ];

    const S11_STARTER_PRESETS = [
        {
            id: 'preset_s11_tundra',
            user: 'CodmCinema S11 Meta',
            kind: 'gunsmith',
            mode: 'S11 · Secret Cache',
            title: 'LW3-Tundra — Mothership Secret Cache Quickscope',
            code: 'LW3-TUNDRA-S11-SC',
            notes: 'Replaces Grau 5.56 in S11 Secret Caches. Fast ADS build: Tactical Suppressor, Hammer Forged Barrel, Bandit Steady Stock, Serpent Wrap, 7 Rnd Mag.',
            isPreset: true
        },
        {
            id: 'preset_s11_qq9',
            user: 'CodmCinema S11 Meta',
            kind: 'gunsmith',
            mode: 'S11 · MP Buffed',
            title: 'QQ9 — S11 Buffed 10mm 30-Round Aggro SMG',
            code: 'QQ9-10MM-S11-BUFF',
            notes: 'Built around S11 10mm 30-Round Reload range & leg multiplier buffs: Monolithic Integral Suppressor, No Stock, OWC Laser, 10mm 30 Rnd Mag, Granulated Grip.',
            isPreset: true
        },
        {
            id: 'preset_s11_hbra3',
            user: 'CodmCinema S11 Meta',
            kind: 'gunsmith',
            mode: 'S11 · MP Buffed',
            title: 'HBRa3 — S11 Arm Multiplier & ADS Buff AR',
            code: 'HBRA3-S11-ADS',
            notes: 'Takes advantage of S11 upper/lower arm damage & ADS time buffs: Tactical Suppressor, Ranger Barrel, No Stock, OWC Laser, Extended Mag.',
            isPreset: true
        },
        {
            id: 'preset_s11_dp27',
            user: 'CodmCinema S11 Meta',
            kind: 'gunsmith',
            mode: 'S11 · LMG Buffed',
            title: 'DP27 — S11 Sprint, Reload & Low-Sway LMG',
            code: 'DP27-S11-LMG',
            notes: 'S11 buffed reload speed, sprint speed, and reduced ADS firing sway. Hold lanes in Safeguard or 10v10 Shipment.',
            isPreset: true
        },
        {
            id: 'preset_s11_lms',
            user: 'CodmCinema S11 Meta',
            kind: 'gunsmith',
            mode: 'S11 · LM-S',
            title: 'LM-S Marksman — Winter Wasteland Long-Range',
            code: 'LM-S-S11-RANGE',
            notes: 'Recommended S11 Marksman setup: Monolithic Suppressor, Long Range Barrel, Tactical Foregrip, Stippled Grip Tape, Extended Mag.',
            isPreset: true
        },
        {
            id: 'preset_s11_bounty',
            user: 'CodmCinema S11 Meta',
            kind: 'gunsmith',
            mode: 'S11 · Bounty Cashout',
            title: 'Bounty Cashout Rush — Fast Deposit Mobility',
            code: 'S11-BOUNTY-RUSH',
            notes: 'Built for 8-player Bounty Cashout ATM deposits: Lightweight Barrel, No Stock, Tactical Laser, Fast Reload Mag, Granulated Grip.',
            isPreset: true
        },
        {
            id: 'preset_s11_verdansk',
            user: 'CodmCinema S11 Meta',
            kind: 'gunsmith',
            mode: 'S11 · BR Verdansk',
            title: 'Verdansk Fallout Squad — Shock Stick + Medic',
            code: 'S11-VERDANSK-SUP',
            notes: 'Pair LM-S or Bruen MK9 with Shock Stick Tactical to counter vehicles & equipment while contesting Nuka-Cola Buy Stations.',
            isPreset: true
        }
    ];

    function copyText(text, btn) {
        const done = () => {
            const old = btn.textContent;
            btn.textContent = '✅ Copied!';
            setTimeout(() => { btn.textContent = old; }, 1500);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
        } else {
            fallbackCopy(text, done);
        }
    }

    function fallbackCopy(text, done) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); done(); } catch { /* ignore */ }
        ta.remove();
    }

    function buildGunsmithForm() {
        gsFormWrap.replaceChildren();
        const css = 'width:100%; box-sizing:border-box; padding:9px; margin-bottom:8px; border-radius:8px; border:1px solid #475569; background:#0f172a; color:#f8fafc;';

        const kind = el('select', css);
        [['gunsmith', '🔫 Weapon Gunsmith'], ['sensitivity', '🎯 Sensitivity / HUD']].forEach(([val, lbl]) => {
            const o = document.createElement('option');
            o.value = val;
            o.textContent = lbl;
            kind.appendChild(o);
        });

        const mode = el('select', css);
        ['S11', 'Bounty Cashout', 'MP', 'BR', 'Sniper', 'SMG', 'AR'].forEach((m) => {
            const o = document.createElement('option');
            o.value = m;
            o.textContent = m;
            mode.appendChild(o);
        });

        const title = el('input', css);
        title.type = 'text';
        title.maxLength = 60;
        title.placeholder = 'Build name (e.g. Kilo 141 Low Recoil)';

        const code = el('input', css);
        code.type = 'text';
        code.maxLength = 80;
        code.placeholder = 'Share code (e.g. Kilo 141-1A2B3C4D)';

        const notes = el('textarea', css + ' min-height:70px; resize:vertical;');
        notes.maxLength = 300;
        notes.placeholder = 'Attachments or sensitivity notes...';

        const submit = el('button', 'width:100%; padding:10px; border:none; border-radius:8px; background:#22c55e; color:#fff; font-weight:bold; cursor:pointer;', 'Publish Build');
        submit.type = 'button';
        submit.addEventListener('click', async () => {
            const user = me();
            if (!user) { toast('Please log in to share a build.'); return; }
            const t = title.value.trim();
            const c = code.value.trim();
            const n = notes.value.trim();
            if (!t || !c) { toast('Enter both a build name and share code.'); return; }

            const db = getDb();
            if (!db) { toast('Database unavailable.'); return; }
            submit.disabled = true;
            try {
                await db.collection('loadouts').add({
                    user,
                    kind: kind.value,
                    mode: mode.value,
                    title: t,
                    code: c,
                    notes: n,
                    likes: [],
                    createdAt: window.firebase.firestore.FieldValue.serverTimestamp()
                });
                gsFormWrap.style.display = 'none';
                buildGunsmithForm();
                toast('Build published!');
            } catch (err) {
                console.error('Could not publish loadout:', err);
                toast('Failed to publish build.');
            } finally {
                submit.disabled = false;
            }
        });

        gsFormWrap.append(kind, mode, title, code, notes, submit);
    }

    function renderGunsmithList() {
        if (!gsListWrap) return;
        gsListWrap.replaceChildren();

        renderGsLeaderboard();
        const copiesMap = loadGsCopies();
        const combinedItems = [...gsItems, ...S11_STARTER_PRESETS];
        const filtered = combinedItems.filter((item) => {
            if (gsFilter === 'S11' && !String(item.mode || '').toLowerCase().includes('s11') && !String(item.mode || '').toLowerCase().includes('bounty')) return false;
            if (gsFilter === 'gunsmith' && item.kind !== 'gunsmith') return false;
            if (gsFilter === 'sensitivity' && item.kind !== 'sensitivity') return false;
            if ((gsFilter === 'MP' || gsFilter === 'BR') && !String(item.mode || '').includes(gsFilter)) return false;
            if (!gsQuery) return true;
            const hay = [item.title || '', item.user || '', item.code || '', item.notes || '', item.mode || ''].join(' ').toLowerCase();
            return hay.includes(gsQuery);
        });

        if (gsSort === 'popular') {
            filtered.sort((a, b) => {
                const sa = (Array.isArray(a.likes) ? a.likes.length : 0) * 2 + Number(copiesMap[a.id] || 0);
                const sb = (Array.isArray(b.likes) ? b.likes.length : 0) * 2 + Number(copiesMap[b.id] || 0);
                return sb - sa;
            });
        }

        if (!filtered.length) {
            gsListWrap.appendChild(el('p', 'color:#94a3b8; font-size:13px; text-align:center; padding:20px;', 'No builds found. Share the first loadout or sensitivity code above!'));
            return;
        }

        const current = me();
        const db = getDb();
        filtered.forEach((item) => {
            const card = el('div', 'background:#1e293b; border:1px solid #334155; border-left:3px solid #ff4655; border-radius:10px; padding:12px; margin-bottom:12px;');

            const head = el('div', 'display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px;');
            const left = el('div', 'display:flex; align-items:center; gap:6px; flex-wrap:wrap;');
            const gsAuthor = el('b', 'color:#f8fafc; font-size:14px; cursor:pointer; text-decoration:underline; text-decoration-color:rgba(56,189,248,0.45);', item.user || 'Player');
            gsAuthor.addEventListener('click', () => {
                if (window.CodmCreatorPopup && item.user && !item.isPreset) {
                    window.CodmCreatorPopup.open(item.user);
                }
            });
            left.appendChild(gsAuthor);
            const followBtn = el('button', 'display:none;', '');
            followBtn.type = 'button';
            followBtn.className = 'follow-creator-btn';
            bindButton(followBtn, item.user || '');
            left.appendChild(followBtn);

            const badge = el('span', 'font-size:11px; padding:2px 8px; border-radius:99px; background:#0f172a; border:1px solid #334155; color:#38bdf8; font-weight:bold;', `${item.kind === 'sensitivity' ? '🎯' : '🔫'} ${item.mode || 'MP'}`);
            head.append(left, badge);

            const title = el('h4', 'margin:0 0 6px; color:#f8fafc; font-size:15px;', item.title || 'CODM Build');
            card.append(head, title);

            if (item.notes) {
                card.appendChild(el('p', 'margin:0 0 10px; color:#cbd5e1; font-size:13px; white-space:pre-wrap; word-break:break-word;', item.notes));
            }

            const codeBox = el('div', 'display:flex; align-items:center; justify-content:space-between; gap:8px; background:#0f172a; border:1px dashed #ff4655; border-radius:8px; padding:8px 10px; margin-bottom:10px;');
            const codeText = el('code', 'color:#fbbf24; font-size:13px; overflow-wrap:anywhere;', item.code || '');
            const initCopies = Number(copiesMap[item.id] || 0);
            const copyBtn = el('button', 'width:auto !important; flex:none; margin:0; padding:6px 12px; background:#ff4655; color:#fff; border:none; border-radius:6px; font-size:12px; font-weight:bold; cursor:pointer;', initCopies > 0 ? `📋 Copy (${initCopies})` : '📋 Copy');
            copyBtn.type = 'button';
            copyBtn.addEventListener('click', () => {
                const total = incGsCopy(item.id);
                copyText(item.code || '', copyBtn);
                setTimeout(() => {
                    copyBtn.textContent = total > 0 ? `📋 Copy (${total})` : '📋 Copy';
                    renderGsLeaderboard();
                }, 1550);
            });
            codeBox.append(codeText, copyBtn);
            card.appendChild(codeBox);

            const actions = el('div', 'display:flex; gap:8px; align-items:center;');
            if (item.isPreset) {
                actions.appendChild(el('span', 'font-size:11px; color:#38bdf8; font-weight:bold;', '❄️ Season 11 Starter Preset'));
            } else {
                const likes = Array.isArray(item.likes) ? item.likes : [];
                const liked = Boolean(current && likes.includes(current));
                const likeBtn = el('button', `width:auto !important; flex:none; margin:0; padding:6px 12px; border-radius:8px; border:1px solid ${liked ? '#ff4655' : '#334155'}; background:${liked ? '#3b1220' : '#0f172a'}; color:#fff; font-size:12px; cursor:pointer;`, `${liked ? '❤️' : '🤍'} ${likes.length}`);
                likeBtn.type = 'button';
                likeBtn.addEventListener('click', async () => {
                    if (!current) { toast('Log in to like builds.'); return; }
                    if (!db) return;
                    const FV = window.firebase.firestore.FieldValue;
                    try {
                        await db.collection('loadouts').doc(item.id).update({
                            likes: liked ? FV.arrayRemove(current) : FV.arrayUnion(current)
                        });
                    } catch (err) {
                        console.warn('Could not like loadout:', err);
                    }
                });
                actions.appendChild(likeBtn);

                if (current && (current === item.user || isAdmin())) {
                    const delBtn = el('button', 'width:auto !important; flex:none; margin:0; padding:6px 12px; border-radius:8px; border:none; background:#ef4444; color:#fff; font-size:12px; font-weight:bold; cursor:pointer;', 'Delete');
                    delBtn.type = 'button';
                    delBtn.addEventListener('click', async () => {
                        if (!confirm('Delete this build?')) return;
                        try { await db.collection('loadouts').doc(item.id).delete(); } catch (err) { toast('Could not delete.'); }
                    });
                    actions.appendChild(delBtn);
                }
            }

            card.appendChild(actions);
            gsListWrap.appendChild(card);
        });
    }

    function mountGunsmith() {
        if (gsSection && gsSection.childElementCount > 0) return true;
        gsSection = document.getElementById('gunsmithSection');
        if (!gsSection) return false;

        gsSection.replaceChildren();
        gsSection.appendChild(el('h4', 'color:#ff4655; margin-bottom:6px;', '🔫 Gunsmith & Sensitivity Hub'));
        gsSection.appendChild(el('p', 'color:#94a3b8; font-size:13px; margin:0 0 10px;', 'Share CODM weapon loadout codes and sensitivity presets with 1-tap copy.'));
        gsSection.appendChild(el('div', 'background:rgba(245,158,11,0.12); border:1px solid rgba(245,158,11,0.4); border-radius:8px; padding:8px 10px; margin-bottom:12px; color:#fde68a; font-size:12px; line-height:1.4;', '⚠️ S11 Balance Watch: Static-HV & Nail Gun (BR/DMZ) received range nerfs; DP27, HBRa3 & QQ9 10mm were buffed.'))

        const toggleBtn = el('button', 'width:auto !important; margin:0 0 10px; padding:8px 14px; background:#22c55e; color:#fff; border:none; border-radius:8px; font-weight:bold; font-size:13px; cursor:pointer;', '+ Share Loadout / Sensi');
        toggleBtn.type = 'button';
        toggleBtn.addEventListener('click', () => {
            if (!me()) { toast('Please log in to share a build.'); return; }
            gsFormWrap.style.display = gsFormWrap.style.display === 'none' ? 'block' : 'none';
        });
        gsSection.appendChild(toggleBtn);

        gsFormWrap = el('div', 'display:none; background:#1e293b; border:1px solid #334155; border-radius:10px; padding:12px; margin-bottom:12px;');
        buildGunsmithForm();
        gsSection.appendChild(gsFormWrap);

        const filterBar = el('div', 'feed-filter-bar');
        const search = el('input', '');
        search.type = 'text';
        search.placeholder = 'Search weapon, creator, or code...';
        search.addEventListener('input', () => {
            gsQuery = search.value.trim().toLowerCase();
            renderGunsmithList();
        });

        const chips = el('div', 'feed-tag-chips');
        GS_FILTERS.forEach((f) => {
            const b = el('button', '', f.label);
            b.type = 'button';
            b.className = 'feed-tag-btn' + (f.id === gsFilter ? ' active' : '');
            b.addEventListener('click', () => {
                gsFilter = f.id;
                chips.querySelectorAll('.feed-tag-btn').forEach((x) => x.classList.remove('active'));
                b.classList.add('active');
                renderGunsmithList();
            });
            chips.appendChild(b);
        });
        filterBar.append(search, chips);
        gsSection.appendChild(filterBar);

        const sortRow = el('div', 'display:flex; align-items:center; justify-content:space-between; gap:8px; margin:8px 0 10px;');
        sortRow.appendChild(el('span', 'color:#94a3b8; font-size:12px;', 'Sort builds:'));
        const sortSel = el('select', 'width:auto; padding:6px 10px; border-radius:8px; border:1px solid #475569; background:#0f172a; color:#f8fafc; font-size:12px;');
        [['newest', '🕒 Newest'], ['popular', '🔥 Most Popular']].forEach(([val, lbl]) => {
            const o = document.createElement('option');
            o.value = val;
            o.textContent = lbl;
            sortSel.appendChild(o);
        });
        sortSel.value = gsSort;
        sortSel.addEventListener('change', () => {
            gsSort = sortSel.value;
            renderGunsmithList();
        });
        sortRow.appendChild(sortSel);
        gsSection.appendChild(sortRow);

        gsBoardWrap = el('div', 'display:none; background:#1e293b; border:1px solid #334155; border-left:3px solid #fbbf24; border-radius:10px; padding:12px; margin-bottom:12px;');
        gsSection.appendChild(gsBoardWrap);

        gsListWrap = el('div');
        gsSection.appendChild(gsListWrap);
        return true;
    }

    function startGunsmithListener() {
        if (gsUnsub) return;
        const db = getDb();
        if (!db) return;
        gsUnsub = db.collection('loadouts').orderBy('createdAt', 'desc').limit(60).onSnapshot((snap) => {
            gsItems = snap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
            window.__codmGsItems = gsItems;
            renderGunsmithList();
        }, (err) => console.warn('Loadouts listener error:', err));
    }

    window.CodmGunsmith = {
        onTab(presetFilter) {
            if (typeof presetFilter === 'string') gsFilter = presetFilter;
            if (!mountGunsmith()) return;
            const chips = gsSection.querySelectorAll('.feed-tag-btn');
            chips.forEach((c) => {
                const match = GS_FILTERS.find((f) => f.label === c.textContent);
                c.classList.toggle('active', Boolean(match && match.id === gsFilter));
            });
            startGunsmithListener();
            renderGunsmithList();
        }
    };

    window.addEventListener('DOMContentLoaded', () => {
        initFeedSourceTabs();
        syncFollowing();
    });
    window.addEventListener('codm:auth-change', syncFollowing);
    setInterval(syncFollowing, 15000);
})();


// =====================================================================
// v1.7.0 UPGRADE: LIVE SEASON 11 EVENT CALENDAR + SQUAD & ROOM LFG BOARD
// =====================================================================
(function () {
    'use strict';

    // Official CODM Season 11 Winter Wasteland calendar milestones (UTC)
    const S11_EVENTS = [
        {
            at: Date.UTC(2026, 11, 16, 23, 59, 59),
            title: '10v10 Shipment, Safeguard & Nowhere to Hide Ending',
            desc: 'Current S11 playlists rotate out Dec 16. Wasteland 141 Ch. 2 & Mythic Free Trial open Dec 17!'
        },
        {
            at: Date.UTC(2026, 11, 17, 0, 0, 0),
            title: 'Wasteland 141 Ch. 2 & Mythic Free Trial',
            desc: 'Scorpion Country, Mythic Free Trial, Carnival Shootout & Gun Fight: Sniper unlock Dec 17.'
        },
        {
            at: Date.UTC(2026, 11, 18, 0, 0, 0),
            title: 'Flaming Lotus Mythic Drop',
            desc: 'Flaming Lotus Mythic Drop opens Dec 18 (runs through Jan 16) while Scorpion Country & Mythic Free Trial are live!'
        },
        {
            at: Date.UTC(2026, 11, 19, 0, 0, 0),
            title: 'Capylulu First Store Offer',
            desc: 'Capylulu Headgear & First Store Offer arrive Dec 19. Hold extra CP for the Dec 22 Holiday Sale.'
        },
        {
            at: Date.UTC(2026, 11, 22, 0, 0, 0),
            title: '12 Days of Deals Holiday Sale',
            desc: 'Draws, crates & bundles discounted Dec 22 – Jan 2 (including Ghost: Loose Ends Bundle).'
        },
        {
            at: Date.UTC(2026, 11, 24, 0, 0, 0),
            title: 'Wasteland 141 Ch. 3, Capylulu & Iron Saint Draw',
            desc: 'West Tek Secrets, Operation: Capylulu, Hardcore Collection & Iron Saint Draw (LM-S — Ashes of Yule) open Dec 24.'
        },
        {
            at: Date.UTC(2026, 11, 25, 0, 0, 0),
            title: 'Holiday Series Armory',
            desc: 'Holiday Series Armory runs Dec 25 – Feb 2.'
        },
        {
            at: Date.UTC(2026, 11, 27, 0, 0, 0),
            title: 'Golden Turn Draw',
            desc: 'Golden Turn Draw opens Dec 27 – Jan 9.'
        },
        {
            at: Date.UTC(2026, 11, 29, 0, 0, 0),
            title: 'Ghost: Loose Ends Bundle & Revenger Draw',
            desc: 'Ghost — Loose Ends returns Dec 29 – Jan 4 alongside Revenger Draw.'
        },
        {
            at: Date.UTC(2026, 11, 31, 0, 0, 0),
            title: "Rebirth Island BR & Heaven's Lance Draw",
            desc: "Rebirth Island BR & Heaven's Lance Draw run Dec 31 – Jan 13."
        },
        {
            at: Date.UTC(2027, 0, 1, 0, 0, 0),
            title: 'Grim Ending Mythic Drop',
            desc: 'New Year Mythic rerun runs Jan 1 – Jan 30.'
        },
        {
            at: Date.UTC(2027, 0, 13, 23, 59, 59),
            title: 'Season 11 Bounty Cashout & Mythic Trial Finale',
            desc: 'Final days to bank 100 coins in Bounty Cashout and finish Mythic Free Trial phases.'
        }
    ];

    function updateCountdown() {
        const elTimer = document.getElementById('s11Countdown');
        const elTitle = document.getElementById('s11EventTitle');
        const elDesc = document.getElementById('s11EventDesc');
        if (!elTimer) return;

        const now = Date.now();
        const nextEvent = S11_EVENTS.find((ev) => ev.at > now);
        if (!nextEvent) {
            elTimer.textContent = '🔥 SEASON FINALE LIVE';
            elTimer.classList.add('is-live');
            if (elTitle) elTitle.textContent = 'Season 11: Winter Wasteland Live';
            if (elDesc) elDesc.textContent = 'Fallout in Verdansk, Bounty Cashout & LM-S Marksman Rifle active.';
            return;
        }

        if (elTitle) elTitle.textContent = 'Next Drop: ' + nextEvent.title;
        if (elDesc) elDesc.textContent = nextEvent.desc;
        elTimer.classList.remove('is-live');

        const diff = nextEvent.at - now;
        const days = Math.floor(diff / 86400000);
        const hours = Math.floor((diff % 86400000) / 3600000);
        const mins = Math.floor((diff % 3600000) / 60000);
        const secs = Math.floor((diff % 60000) / 1000);
        elTimer.textContent = `${days}d ${String(hours).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
    }

    function initS11Banner() {
        updateCountdown();
        setInterval(updateCountdown, 1000);

        const cta = document.getElementById('s11GunsmithBtn');
        if (cta && cta.dataset.bound !== '1') {
            cta.dataset.bound = '1';
            cta.addEventListener('click', () => {
                const navBtn = document.getElementById('gunsmithNavBtn');
                if (typeof window.switchTab === 'function') {
                    window.switchTab('gunsmithSection', navBtn ? { currentTarget: navBtn } : undefined);
                }
                if (window.CodmGunsmith && typeof window.CodmGunsmith.onTab === 'function') {
                    window.CodmGunsmith.onTab('S11');
                }
            });
        }

        const lfgBtn = document.getElementById('s11LfgBtn');
        if (lfgBtn && lfgBtn.dataset.bound !== '1') {
            lfgBtn.dataset.bound = '1';
            lfgBtn.addEventListener('click', () => {
                const navBtn = document.getElementById('lfgNavBtn');
                if (typeof window.switchTab === 'function') {
                    window.switchTab('lfgSection', navBtn ? { currentTarget: navBtn } : undefined);
                }
                if (window.CodmLfg && typeof window.CodmLfg.onTab === 'function') {
                    window.CodmLfg.onTab();
                }
            });
        }
    }

    // ---------- Squad & Room Code LFG Board ----------
    const LFG_LOCAL_KEY = 'codm_squad_lfg_local_v1';
    const LFG_MODES = ['all', 'Gun Fight: Sniper', 'Scorpion Country', 'Nuketown Russia', 'BR Verdansk', 'Bounty Cashout', 'MP Ranked', 'Private Room'];
    let lfgSection = null;
    let lfgFormWrap = null;
    let lfgListWrap = null;
    let lfgFilter = 'all';
    let lfgItems = [];
    window.__codmLfgItems = lfgItems;
    let lfgUnsub = null;

    function getDb() {
        return window.firebase && window.firebase.firestore ? window.firebase.firestore() : null;
    }
    function me() {
        return (localStorage.getItem('codm_username') || '').trim();
    }
    function isAdmin() {
        return typeof isAdminUser === 'function' && isAdminUser();
    }
    function toast(msg) {
        if (typeof showWelcomeToast === 'function') showWelcomeToast(msg);
        else alert(msg);
    }
    function el(tag, css, text) {
        const node = document.createElement(tag);
        if (css) node.style.cssText = css;
        if (text !== undefined) node.textContent = text;
        return node;
    }
    function copyLfgCode(text, btn) {
        const done = () => {
            const old = btn.textContent;
            btn.textContent = '✅ Copied!';
            setTimeout(() => { btn.textContent = old; }, 1500);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(done, () => {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                try { document.execCommand('copy'); done(); } catch { /* ignore */ }
                ta.remove();
            });
        }
    }
    function loadLocalLfg() {
        try {
            const arr = JSON.parse(localStorage.getItem(LFG_LOCAL_KEY) || '[]');
            return Array.isArray(arr) ? arr : [];
        } catch {
            return [];
        }
    }
    function saveLocalLfg(list) {
        try { localStorage.setItem(LFG_LOCAL_KEY, JSON.stringify(list.slice(0, 30))); } catch { /* ignore */ }
    }

    function buildLfgForm() {
        lfgFormWrap.replaceChildren();
        const css = 'width:100%; box-sizing:border-box; padding:9px; margin-bottom:8px; border-radius:8px; border:1px solid #475569; background:#0f172a; color:#f8fafc;';

        const modeSel = el('select', css);
        ['Gun Fight: Sniper', 'Scorpion Country', 'Nuketown Russia', 'BR Verdansk', 'Bounty Cashout', 'MP Ranked', 'Private Room'].forEach((m) => {
            const o = document.createElement('option');
            o.value = m;
            o.textContent = m;
            modeSel.appendChild(o);
        });

        const tagSel = el('select', css);
        ['Mic On · Any Rank', 'Mic On · Legendary+', 'No Mic · Chill', 'Need 1-2 Players', '1v1 / Scrim'].forEach((t) => {
            const o = document.createElement('option');
            o.value = t;
            o.textContent = t;
            tagSel.appendChild(o);
        });

        const codeInput = el('input', css);
        codeInput.type = 'text';
        codeInput.maxLength = 40;
        codeInput.placeholder = 'Room / Team Code or IGN (e.g. ROOM-8421)';

        const noteInput = el('input', css);
        noteInput.type = 'text';
        noteInput.maxLength = 120;
        noteInput.placeholder = 'Goal (e.g. Farming Nuka-Cola Caps & Power Armor)';

        const postBtn = el('button', 'width:100%; padding:10px; border:none; border-radius:8px; background:#22c55e; color:#fff; font-weight:bold; cursor:pointer;', 'Post Squad / Room');
        postBtn.type = 'button';
        postBtn.addEventListener('click', async () => {
            const user = me();
            if (!user) { toast('Please log in to post a squad code.'); return; }
            const code = codeInput.value.trim();
            if (!code) { toast('Enter a room code, team code, or IGN.'); return; }
            const entry = {
                user,
                mode: modeSel.value,
                tag: tagSel.value,
                code,
                note: noteInput.value.trim()
            };

            const db = getDb();
            postBtn.disabled = true;
            try {
                if (db && !window.__codmOffline) {
                    await db.collection('squad_lfg').add({
                        ...entry,
                        createdAt: window.firebase.firestore.FieldValue.serverTimestamp()
                    });
                } else {
                    throw new Error('Offline');
                }
                lfgFormWrap.style.display = 'none';
                buildLfgForm();
                toast('Squad code posted!');
            } catch (err) {
                const localList = loadLocalLfg();
                localList.unshift({ ...entry, id: 'local_' + Date.now(), isLocal: true });
                saveLocalLfg(localList);
                lfgFormWrap.style.display = 'none';
                buildLfgForm();
                renderLfgList();
                toast('Saved locally (syncs when rules allow).');
            } finally {
                postBtn.disabled = false;
            }
        });

        lfgFormWrap.append(modeSel, tagSel, codeInput, noteInput, postBtn);
    }

    function renderLfgList() {
        if (!lfgListWrap) return;
        lfgListWrap.replaceChildren();

        const combined = [...lfgItems, ...loadLocalLfg()];
        const filtered = combined.filter((item) => lfgFilter === 'all' || String(item.mode || '') === lfgFilter);

        if (!filtered.length) {
            lfgListWrap.appendChild(el('p', 'color:#94a3b8; font-size:13px; text-align:center; padding:20px;', 'No active squads yet. Tap "+ Post Squad / Room Code" to invite players!'));
            return;
        }

        const current = me();
        const db = getDb();
        filtered.forEach((item) => {
            const card = el('div', 'lfg-card');
            const head = el('div', 'lfg-card-head');

            const left = el('div', 'display:flex; align-items:center; gap:6px; flex-wrap:wrap;');
            const lfgAuthor = el('b', 'color:#f8fafc; font-size:14px; cursor:pointer; text-decoration:underline; text-decoration-color:rgba(56,189,248,0.45);', item.user || 'Player');
            lfgAuthor.addEventListener('click', () => {
                if (window.CodmCreatorPopup && item.user) {
                    window.CodmCreatorPopup.open(item.user);
                }
            });
            left.appendChild(lfgAuthor);
            if (window.CodmFollow && typeof window.CodmFollow.bindButton === 'function') {
                const followBtn = el('button', 'display:none;', '');
                followBtn.type = 'button';
                followBtn.className = 'follow-creator-btn';
                window.CodmFollow.bindButton(followBtn, item.user || '');
                left.appendChild(followBtn);
            }

            const badge = el('span', 'lfg-mode-badge', `${item.mode || 'MP'} · ${item.tag || 'Any'}`);
            head.append(left, badge);
            card.appendChild(head);

            if (item.note) {
                card.appendChild(el('p', 'margin:0 0 10px; color:#cbd5e1; font-size:13px; word-break:break-word;', item.note));
            }

            const codeBox = el('div', 'lfg-code-box');
            codeBox.appendChild(el('code', 'color:#46f5a0; font-size:13px; font-weight:bold; overflow-wrap:anywhere;', item.code || ''));
            const copyBtn = el('button', 'lfg-copy-btn', '📋 Copy Code');
            copyBtn.type = 'button';
            copyBtn.addEventListener('click', () => copyLfgCode(item.code || '', copyBtn));
            codeBox.appendChild(copyBtn);
            card.appendChild(codeBox);

            if (current && (current === item.user || isAdmin())) {
                const delBtn = el('button', 'width:auto !important; flex:none; margin:0; padding:6px 12px; border-radius:8px; border:none; background:#ef4444; color:#fff; font-size:12px; font-weight:bold; cursor:pointer;', 'Close Room');
                delBtn.type = 'button';
                delBtn.addEventListener('click', async () => {
                    if (item.isLocal) {
                        saveLocalLfg(loadLocalLfg().filter((x) => x.id !== item.id));
                        renderLfgList();
                        return;
                    }
                    if (!db) return;
                    try { await db.collection('squad_lfg').doc(item.id).delete(); } catch { toast('Could not remove room.'); }
                });
                card.appendChild(delBtn);
            }

            lfgListWrap.appendChild(card);
        });
    }

    function mountLfg() {
        if (lfgSection && lfgSection.childElementCount > 0) return true;
        lfgSection = document.getElementById('lfgSection');
        if (!lfgSection) return false;

        lfgSection.replaceChildren();
        lfgSection.appendChild(el('h4', 'color:#38bdf8; margin-bottom:6px;', '👥 Squad & Room Code LFG Board'));
        lfgSection.appendChild(el('p', 'color:#94a3b8; font-size:13px; margin:0 0 12px;', 'Post your Verdansk Fallout, Bounty Cashout, or Private Room code for instant 1-tap copy.'));

        const toggleBtn = el('button', 'width:auto !important; margin:0 0 10px; padding:8px 14px; background:#22c55e; color:#fff; border:none; border-radius:8px; font-weight:bold; font-size:13px; cursor:pointer;', '+ Post Squad / Room Code');
        toggleBtn.type = 'button';
        toggleBtn.addEventListener('click', () => {
            if (!me()) { toast('Please log in to post a squad code.'); return; }
            lfgFormWrap.style.display = lfgFormWrap.style.display === 'none' ? 'block' : 'none';
        });
        lfgSection.appendChild(toggleBtn);

        lfgFormWrap = el('div', 'display:none; background:#1e293b; border:1px solid #334155; border-radius:10px; padding:12px; margin-bottom:12px;');
        buildLfgForm();
        lfgSection.appendChild(lfgFormWrap);

        const chips = el('div', 'feed-tag-chips');
        chips.style.marginBottom = '12px';
        LFG_MODES.forEach((m) => {
            const b = el('button', '', m === 'all' ? 'All Modes' : m);
            b.type = 'button';
            b.className = 'feed-tag-btn' + (m === lfgFilter ? ' active' : '');
            b.addEventListener('click', () => {
                lfgFilter = m;
                chips.querySelectorAll('.feed-tag-btn').forEach((x) => x.classList.remove('active'));
                b.classList.add('active');
                renderLfgList();
            });
            chips.appendChild(b);
        });
        lfgSection.appendChild(chips);

        lfgListWrap = el('div');
        lfgSection.appendChild(lfgListWrap);
        return true;
    }

    function startLfgListener() {
        if (lfgUnsub) return;
        const db = getDb();
        if (!db) return;
        lfgUnsub = db.collection('squad_lfg').orderBy('createdAt', 'desc').limit(40).onSnapshot((snap) => {
            lfgItems = snap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
            window.__codmLfgItems = lfgItems;
            renderLfgList();
        }, (err) => console.warn('Squad LFG listener error:', err));
    }

    window.CodmLfg = {
        onTab() {
            if (!mountLfg()) return;
            startLfgListener();
            renderLfgList();
        }
    };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initS11Banner);
    else initS11Banner();
})();


// =====================================================================
// v1.8.0 UPGRADE: MYTHIC FREE TRIAL TRACKER & CREATOR PROFILE POPUP
// =====================================================================
(function () {
    'use strict';

    const TRIAL_KEY = 'codm_mythic_trial_v1';
    const ROLLS_LOCAL_KEY = 'codm_mythic_rolls_local_v1';

    function getDb() {
        return window.firebase && window.firebase.firestore ? window.firebase.firestore() : null;
    }
    function me() {
        return (localStorage.getItem('codm_username') || '').trim();
    }
    function toast(msg) {
        if (typeof showWelcomeToast === 'function') showWelcomeToast(msg);
        else alert(msg);
    }
    function todayStr() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    function loadTrialState() {
        try {
            const raw = JSON.parse(localStorage.getItem(TRIAL_KEY) || '{}');
            return raw && typeof raw === 'object' ? raw : {};
        } catch {
            return {};
        }
    }
    function saveTrialState(state) {
        try { localStorage.setItem(TRIAL_KEY, JSON.stringify(state)); } catch { /* ignore */ }
    }
    function loadLocalRolls() {
        try {
            const arr = JSON.parse(localStorage.getItem(ROLLS_LOCAL_KEY) || '[]');
            return Array.isArray(arr) ? arr : [];
        } catch {
            return [];
        }
    }
    function saveLocalRolls(arr) {
        try { localStorage.setItem(ROLLS_LOCAL_KEY, JSON.stringify(arr.slice(0, 20))); } catch { /* ignore */ }
    }

    function renderMyRoll(state) {
        const box = document.getElementById('mythicMyRoll');
        const refreshBtn = document.getElementById('mythicRefreshBtn');
        if (refreshBtn) {
            const claimedToday = state.lastTokenDate === todayStr();
            const count = Number(state.tokens || 0);
            refreshBtn.textContent = claimedToday
                ? `✅ Token Logged (${count})`
                : `🔄 Log Refresh Token (${count})`;
            refreshBtn.classList.toggle('is-done', claimedToday);
        }
        const shareBtn = document.getElementById('mythicShareRollBtn');
        if (shareBtn) {
            shareBtn.style.display = state.weapon ? 'block' : 'none';
        }
        if (!box) return;
        if (!state.weapon) {
            box.textContent = 'No trial gun logged yet. Roll in-game and save your blueprint above!';
            return;
        }
        box.innerHTML = '';
        const label = document.createElement('span');
        label.textContent = `Your Roll: ${state.weapon} · ${state.rating || '🔥 Must Try'}`;
        box.appendChild(label);
    }

    function renderCommunityRolls(remoteItems) {
        const wrap = document.getElementById('mythicCommunityRolls');
        if (!wrap) return;
        wrap.replaceChildren();
        const combined = [...(Array.isArray(remoteItems) ? remoteItems : []), ...loadLocalRolls()];
        if (!combined.length) return;

        const heading = document.createElement('div');
        heading.className = 'mythic-community-title';
        heading.textContent = 'Recent Community Rolls';
        wrap.appendChild(heading);

        combined.slice(0, 4).forEach((item) => {
            const row = document.createElement('div');
            row.className = 'mythic-roll-item';
            const left = document.createElement('span');
            left.className = 'mythic-roll-user';
            left.textContent = `${item.user || 'Player'}: `;
            const gun = document.createElement('b');
            gun.textContent = item.weapon || '';
            left.appendChild(gun);
            const tag = document.createElement('span');
            tag.className = 'mythic-roll-tag';
            tag.textContent = item.rating || '🔥 Must Try';
            row.append(left, tag);
            wrap.appendChild(row);
        });
    }

    function initMythicTrial() {
        const card = document.getElementById('mythicTrialCard');
        if (!card || card.dataset.bound === '1') return;
        card.dataset.bound = '1';

        const state = loadTrialState();
        renderMyRoll(state);
        renderCommunityRolls([]);

        const shareRollBtn = document.getElementById('mythicShareRollBtn');
        if (shareRollBtn) {
            shareRollBtn.addEventListener('click', async () => {
                const s = loadTrialState();
                if (!s.weapon) {
                    showWelcomeToast('Log a mythic trial roll first before sharing.');
                    return;
                }
                const username = currentUser || localStorage.getItem('codm_username') || '';
                if (!username) {
                    showWelcomeToast('Please sign in to share your roll to Global Chat.');
                    return;
                }
                if (!navigator.onLine) {
                    showWelcomeToast('You are offline. Reconnect to share to Global Chat.');
                    return;
                }
                if (!window.firebase || !window.firebase.firestore) {
                    showWelcomeToast('Global Chat is unavailable right now.');
                    return;
                }
                shareRollBtn.disabled = true;
                const origText = shareRollBtn.textContent;
                shareRollBtn.textContent = 'Sharing...';
                try {
                    await window.firebase.firestore().collection('global_chat').add({
                        user: username,
                        text: `✨ Mythic Free Trial Roll: ${s.weapon} (${s.rating || '🔥 Must Try'})`,
                        timestamp: window.firebase.firestore.FieldValue.serverTimestamp()
                    });
                    showWelcomeToast('Roll shared to Global Chat!');
                } catch (err) {
                    console.error('Could not share mythic roll:', err);
                    showWelcomeToast('Could not share roll. Please try again.');
                } finally {
                    shareRollBtn.disabled = false;
                    shareRollBtn.textContent = origText;
                }
            });
        }

        const refreshBtn = document.getElementById('mythicRefreshBtn');
        if (refreshBtn) {
            refreshBtn.addEventListener('click', () => {
                const s = loadTrialState();
                const today = todayStr();
                if (s.lastTokenDate === today) {
                    toast("Today's Refresh Token is already logged!");
                    return;
                }
                s.lastTokenDate = today;
                s.tokens = Number(s.tokens || 0) + 1;
                saveTrialState(s);
                renderMyRoll(s);
                toast(`Refresh Token #${s.tokens} logged!`);
            });
        }

        const saveBtn = document.getElementById('mythicSaveRollBtn');
        const rollInput = document.getElementById('mythicRollInput');
        const ratingSel = document.getElementById('mythicRatingSelect');
        if (saveBtn && rollInput && ratingSel) {
            saveBtn.addEventListener('click', async () => {
                const weapon = rollInput.value.trim();
                if (!weapon) { toast('Enter the weapon blueprint you rolled.'); return; }
                const rating = ratingSel.value;
                const user = me() || 'Guest';

                const s = loadTrialState();
                s.weapon = weapon;
                s.rating = rating;
                s.updatedAt = Date.now();
                saveTrialState(s);
                renderMyRoll(s);
                rollInput.value = '';

                const db = getDb();
                if (db && !window.__codmOffline && me()) {
                    try {
                        await db.collection('mythic_trials').add({
                            user,
                            weapon,
                            rating,
                            createdAt: window.firebase.firestore.FieldValue.serverTimestamp()
                        });
                        toast('Trial roll shared!');
                        return;
                    } catch {
                        /* fall through to local save */
                    }
                }
                const list = loadLocalRolls();
                list.unshift({ user, weapon, rating });
                saveLocalRolls(list);
                renderCommunityRolls([]);
                toast('Trial roll saved!');
            });
        }

        const db = getDb();
        if (db && !window.__codmOffline) {
            try {
                db.collection('mythic_trials')
                    .orderBy('createdAt', 'desc')
                    .limit(6)
                    .onSnapshot((snap) => {
                        const items = snap.docs.map((d) => d.data());
                        renderCommunityRolls(items);
                    }, () => { /* ignore rule denial until deployed */ });
            } catch { /* ignore */ }
        }
    }

    // ---------- Creator Profile Popup ----------
    function closeCreatorPopup() {
        const modal = document.getElementById('creatorProfileModal');
        if (modal) modal.style.display = 'none';
    }

    function openCreatorPopup(username) {
        const modal = document.getElementById('creatorProfileModal');
        if (!modal || !username) return;

        const nameEl = document.getElementById('creatorModalName');
        const metaEl = document.getElementById('creatorModalMeta');
        const statsEl = document.getElementById('creatorModalStats');
        const followBtn = document.getElementById('creatorModalFollowBtn');
        const buildsEl = document.getElementById('creatorModalBuilds');

        if (nameEl) nameEl.textContent = username;
        if (metaEl) metaEl.textContent = 'CodmCinema Community Builder';

        const gsAll = Array.isArray(window.__codmGsItems) ? window.__codmGsItems : [];
        const lfgAll = Array.isArray(window.__codmLfgItems) ? window.__codmLfgItems : [];
        const userBuilds = gsAll.filter((x) => x.user === username);
        const userLfg = lfgAll.filter((x) => x.user === username);
        const totalLikes = userBuilds.reduce((sum, b) => sum + (Array.isArray(b.likes) ? b.likes.length : 0), 0);

        if (statsEl) {
            statsEl.replaceChildren();
            [
                ['Builds', userBuilds.length],
                ['Likes', totalLikes],
                ['LFG Posts', userLfg.length]
            ].forEach(([lbl, val]) => {
                const box = document.createElement('div');
                box.className = 'creator-stat-box';
                const num = document.createElement('b');
                num.textContent = String(val);
                const small = document.createElement('small');
                small.textContent = lbl;
                box.append(num, small);
                statsEl.appendChild(box);
            });
        }

        if (followBtn && window.CodmFollow && typeof window.CodmFollow.bindButton === 'function') {
            window.CodmFollow.bindButton(followBtn, username);
        }

        if (buildsEl) {
            buildsEl.replaceChildren();
            if (userBuilds.length) {
                const hdr = document.createElement('div');
                hdr.className = 'creator-builds-title';
                hdr.textContent = 'Recent Shared Builds';
                buildsEl.appendChild(hdr);
                userBuilds.slice(0, 4).forEach((b) => {
                    const row = document.createElement('div');
                    row.className = 'creator-build-row';
                    const t = document.createElement('b');
                    t.textContent = b.title || 'CODM Build';
                    const c = document.createElement('code');
                    c.textContent = b.code || '';
                    row.append(t, c);
                    buildsEl.appendChild(row);
                });
            } else {
                const empty = document.createElement('p');
                empty.style.cssText = 'color:#94a3b8; font-size:12px; margin:8px 0 0;';
                empty.textContent = 'No shared Gunsmith builds loaded yet.';
                buildsEl.appendChild(empty);
            }
        }

        modal.style.display = 'flex';
    }

    function initCreatorModal() {
        const modal = document.getElementById('creatorProfileModal');
        const closeBtn = document.getElementById('creatorModalCloseBtn');
        if (closeBtn && closeBtn.dataset.bound !== '1') {
            closeBtn.dataset.bound = '1';
            closeBtn.addEventListener('click', closeCreatorPopup);
        }
        if (modal && modal.dataset.bound !== '1') {
            modal.dataset.bound = '1';
            modal.addEventListener('click', (e) => {
                if (e.target === modal) closeCreatorPopup();
            });
        }
    }

    window.CodmCreatorPopup = { open: openCreatorPopup, close: closeCreatorPopup };

    function bootV180() {
        initMythicTrial();
        initCreatorModal();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootV180);
    else bootV180();
})();


// =====================================================================
// v1.9.0 UPGRADE: S11 FREE REWARDS CHECKLIST & HOLIDAY DRAW WISHLIST
// =====================================================================
(function () {
    'use strict';

    const CHECKLIST_KEY = 'codm_s11_checklist_v1';
    const WISHLIST_KEY = 'codm_s11_wishlist_v1';

    const S11_REWARDS = [
        { id: 'w141_c1', label: 'Wasteland 141 Ch. 1: Into the Wasteland', tag: 'Epic Skin · Live' },
        { id: 'w141_c2', label: 'Wasteland 141 Ch. 2: Scorpion Country', tag: 'Epic Skin · Live' },
        { id: 'w141_c3', label: 'Wasteland 141 Ch. 3: West Tek Secrets', tag: 'Opens Dec 24' },
        { id: 'med_vt', label: 'Legendary Medic — Vault-Tec Field Kit', tag: 'Exchange Store' },
        { id: 'capy_pf', label: 'Prizefighters — Capylulu', tag: 'Op: Capylulu' },
        { id: 'capy_a50', label: 'Arctic .50 — Capylulu', tag: 'Op: Capylulu' },
        { id: 'capy_fen', label: "Fennec — Capylulu's Snack Time", tag: 'Op: Capylulu' }
    ];

    const S11_DRAWS = [
        { id: 'flaming_lotus', name: 'Flaming Lotus Mythic Drop', dates: 'Dec 18 – Jan 16', kind: 'Mythic' },
        { id: 'capy_offer', name: 'Capylulu First Store Offer', dates: 'Dec 19 – All Season', kind: 'Store' },
        { id: 'deals_12', name: '12 Days of Deals Holiday Sale', dates: 'Dec 22 – Jan 2', kind: 'Sale' },
        { id: 'throttle_up', name: 'Throttle Up Draw', dates: 'Dec 22 – Jan 4', kind: 'Draw' },
        { id: 'jingle_jingle', name: 'Jingle Jingle Draw', dates: 'Dec 23 – Jan 5', kind: 'Rerun' },
        { id: 'holiday_cheer', name: 'Holiday Cheer Draw', dates: 'Dec 23 – Jan 5', kind: 'Rerun' },
        { id: 'iron_saint', name: 'Iron Saint Draw (LM-S — Ashes of Yule)', dates: 'Dec 24 – Jan 6', kind: 'Draw' },
        { id: 'holiday_armory', name: 'Holiday Series Armory', dates: 'Dec 25 – Feb 2', kind: 'Armory' },
        { id: 'golden_turn', name: 'Golden Turn Draw', dates: 'Dec 27 – Jan 9', kind: 'Draw' },
        { id: 'ghost_bundle', name: 'Ghost — Loose Ends Bundle', dates: 'Dec 29 – Jan 4', kind: 'Bundle' },
        { id: 'revenger', name: 'Revenger Draw', dates: 'Dec 29 – Jan 11', kind: 'Draw' },
        { id: 'heavens_lance', name: "Heaven's Lance Draw", dates: 'Dec 31 – Jan 13', kind: 'Draw' },
        { id: 'grim_ending', name: 'Grim Ending Mythic Drop', dates: 'Jan 1 – Jan 30', kind: 'Mythic' }
    ];

    function loadMap(key) {
        try {
            const raw = JSON.parse(localStorage.getItem(key) || '{}');
            return raw && typeof raw === 'object' ? raw : {};
        } catch {
            return {};
        }
    }
    function saveMap(key, obj) {
        try { localStorage.setItem(key, JSON.stringify(obj)); } catch { /* ignore */ }
    }

    function renderChecklist() {
        const listEl = document.getElementById('s11ChecklistItems');
        const countEl = document.getElementById('s11ChecklistCount');
        const barEl = document.getElementById('s11ProgressBar');
        if (!listEl) return;

        const state = loadMap(CHECKLIST_KEY);
        listEl.replaceChildren();
        let doneCount = 0;

        S11_REWARDS.forEach((item) => {
            const checked = Boolean(state[item.id]);
            if (checked) doneCount += 1;

            const row = document.createElement('label');
            row.className = 's11-check-row' + (checked ? ' is-done' : '');

            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.checked = checked;
            cb.addEventListener('change', () => {
                const s = loadMap(CHECKLIST_KEY);
                s[item.id] = cb.checked;
                saveMap(CHECKLIST_KEY, s);
                renderChecklist();
                if (window.CodmV2) window.CodmV2.refresh();
            });

            const txt = document.createElement('span');
            txt.className = 's11-check-label';
            txt.textContent = item.label;

            const tag = document.createElement('span');
            tag.className = 's11-check-tag';
            tag.textContent = item.tag;

            row.append(cb, txt, tag);
            listEl.appendChild(row);
        });

        const pct = Math.round((doneCount / S11_REWARDS.length) * 100);
        if (countEl) countEl.textContent = `${doneCount} / ${S11_REWARDS.length}`;
        if (barEl) barEl.style.width = `${pct}%`;
    }

    function renderWishlist() {
        const listEl = document.getElementById('s11WishList');
        const countEl = document.getElementById('s11WishCount');
        if (!listEl) return;

        const state = loadMap(WISHLIST_KEY);
        listEl.replaceChildren();
        let savedCount = 0;

        S11_DRAWS.forEach((d) => {
            const saved = Boolean(state[d.id]);
            if (saved) savedCount += 1;

            const row = document.createElement('div');
            row.className = 's11-wish-row' + (saved ? ' is-saved' : '');

            const info = document.createElement('div');
            info.className = 's11-wish-info';
            const name = document.createElement('b');
            name.textContent = d.name;
            const meta = document.createElement('small');
            meta.textContent = `${d.kind} · ${d.dates}`;
            info.append(name, meta);

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 's11-wish-btn' + (saved ? ' is-saved' : '');
            btn.textContent = saved ? '⭐ Saved' : '☆ Save';
            btn.addEventListener('click', () => {
                const s = loadMap(WISHLIST_KEY);
                s[d.id] = !Boolean(s[d.id]);
                saveMap(WISHLIST_KEY, s);
                renderWishlist();
                if (window.CodmV2) window.CodmV2.refresh();
            });

            row.append(info, btn);
            listEl.appendChild(row);
        });

        if (countEl) countEl.textContent = `${savedCount} saved`;
    }

    function bootV190() {
        renderChecklist();
        renderWishlist();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootV190);
    else bootV190();
})();


// =====================================================================
// v2.0.0 UPGRADE: DASHBOARD STRIP, CP BUDGET PLANNER & PROFILE XP/BADGES
// =====================================================================
(function () {
    'use strict';

    const CP_KEY = 'codm_cp_budget_v1';
    const CHECKLIST_KEY = 'codm_s11_checklist_v1';
    const WISHLIST_KEY = 'codm_s11_wishlist_v1';
    const TRIAL_KEY = 'codm_mythic_trial_v1';
    const GS_COPIES_KEY = 'codm_gs_copies_v1';

    function loadJson(key, fallback) {
        try {
            const raw = JSON.parse(localStorage.getItem(key) || '');
            return raw && typeof raw === 'object' ? raw : fallback;
        } catch {
            return fallback;
        }
    }
    function saveJson(key, obj) {
        try { localStorage.setItem(key, JSON.stringify(obj)); } catch { /* ignore */ }
    }
    function me() {
        return (localStorage.getItem('codm_username') || '').trim();
    }
    function getStreakCount() {
        const u = me();
        if (!u) return 0;
        const s = loadJson('codm_streak_' + u, {});
        return Number(s.count || 0);
    }

    function updateDashboardAndXp() {
        const streak = getStreakCount();
        const checkMap = loadJson(CHECKLIST_KEY, {});
        const doneRewards = Object.values(checkMap).filter(Boolean).length;
        const wishMap = loadJson(WISHLIST_KEY, {});
        const savedDraws = Object.values(wishMap).filter(Boolean).length;
        const trial = loadJson(TRIAL_KEY, {});
        const tokens = Number(trial.tokens || 0);
        const copiesMap = loadJson(GS_COPIES_KEY, {});
        const totalCopies = Object.values(copiesMap).reduce((s, n) => s + Number(n || 0), 0);
        const gsCount = (Array.isArray(window.__codmGsItems) ? window.__codmGsItems.length : 0) + 7;

        // 1. Home Quick-Stats Strip
        const elS = document.getElementById('v2DashStreak');
        const elR = document.getElementById('v2DashRewards');
        const elW = document.getElementById('v2DashWish');
        const elB = document.getElementById('v2DashBuilds');
        if (elS) elS.textContent = `${streak}d`;
        if (elR) elR.textContent = `${doneRewards}/7`;
        if (elW) elW.textContent = String(savedDraws);
        if (elB) elB.textContent = `${gsCount}`;

        // 2. CP Budget Planner
        const balInput = document.getElementById('cpBalanceInput');
        const perInput = document.getElementById('cpPerItemInput');
        const sumEl = document.getElementById('cpBudgetSummary');
        if (balInput && perInput && sumEl) {
            const bal = Math.max(0, Number(balInput.value || 0));
            const per = Math.max(0, Number(perInput.value || 0));
            const planned = savedDraws * per;
            const remaining = bal - planned;
            sumEl.textContent = `Planned (${savedDraws} saved): ${planned.toLocaleString()} CP · Remaining: ${remaining.toLocaleString()} CP`;
            sumEl.classList.toggle('is-over', remaining < 0);
        }

        // 3. Profile XP Level & Badges
        const xp = (streak * 25) + (doneRewards * 40) + (tokens * 20) + (totalCopies * 15) + (savedDraws * 10);
        const level = Math.floor(xp / 200) + 1;
        const intoLevel = xp % 200;
        const ranks = ['Rookie', 'Veteran', 'Elite', 'Pro', 'Master', 'Grandmaster', 'Legendary'];
        const rankLabel = ranks[Math.min(level - 1, ranks.length - 1)];

        const lvlEl = document.getElementById('v2XpLevel');
        const txtEl = document.getElementById('v2XpText');
        const barEl = document.getElementById('v2XpBar');
        const gridEl = document.getElementById('v2BadgeGrid');

        if (lvlEl) lvlEl.textContent = `⚡ Level ${level} · ${rankLabel}`;
        if (txtEl) txtEl.textContent = `${intoLevel} / 200 XP (${xp} total)`;
        if (barEl) barEl.style.width = `${Math.round((intoLevel / 200) * 100)}%`;

        if (gridEl) {
            gridEl.replaceChildren();
            const badges = [
                { label: '❄️ S11 Pioneer', earned: true },
                { label: '🔥 7-Day Streak', earned: streak >= 7 },
                { label: '✅ Checklist Pro', earned: doneRewards >= 4 },
                { label: '🎁 Deal Planner', earned: savedDraws >= 2 },
                { label: '🔫 Gunsmith Fan', earned: totalCopies >= 3 },
                { label: '✨ Mythic Roller', earned: tokens >= 1 }
            ];
            badges.forEach((b) => {
                const chip = document.createElement('span');
                chip.className = 'v2-badge-chip' + (b.earned ? ' is-earned' : '');
                chip.textContent = b.label;
                gridEl.appendChild(chip);
            });
        }
    }

    function initDashboardJumps() {
        document.querySelectorAll('#v2DashboardStrip .v2-dash-tile').forEach((btn) => {
            if (btn.dataset.bound === '1') return;
            btn.dataset.bound = '1';
            btn.addEventListener('click', () => {
                const tab = btn.dataset.jumpTab;
                if (tab && typeof window.switchTab === 'function') {
                    const navBtn = document.getElementById('gunsmithNavBtn');
                    window.switchTab(tab, navBtn ? { currentTarget: navBtn } : undefined);
                    return;
                }
                const targetId = btn.dataset.jump;
                if (targetId) {
                    const target = document.getElementById(targetId);
                    if (target) {
                        if (target.style.display === 'none') target.style.display = 'block';
                        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }
                }
            });
        });
    }

    function initCpPlanner() {
        const balInput = document.getElementById('cpBalanceInput');
        const perInput = document.getElementById('cpPerItemInput');
        if (!balInput || !perInput || balInput.dataset.bound === '1') return;
        balInput.dataset.bound = '1';

        const saved = loadJson(CP_KEY, { bal: 0, per: 800 });
        balInput.value = saved.bal || '';
        perInput.value = saved.per !== undefined ? saved.per : 800;

        const saveAndUpdate = () => {
            saveJson(CP_KEY, {
                bal: Number(balInput.value || 0),
                per: Number(perInput.value || 0)
            });
            updateDashboardAndXp();
        };
        balInput.addEventListener('input', saveAndUpdate);
        perInput.addEventListener('input', saveAndUpdate);
    }

    window.CodmV2 = { refresh: updateDashboardAndXp };

    function bootV200() {
        initDashboardJumps();
        initCpPlanner();
        updateDashboardAndXp();
        window.addEventListener('codm:auth-change', updateDashboardAndXp);
        setInterval(updateDashboardAndXp, 5000);
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootV200);
    else bootV200();
})();

// ================= v2.1.0: 12 Days of Deals Countdown & One-Time What's New Modal =================
(function () {
    const DEALS_END_MS = Date.UTC(2027, 0, 2, 23, 59, 59);
    const WHATS_NEW_KEY = 'codm_whats_new_2_1_0';

    function updateDealsCountdown() {
        const el = document.getElementById('deals12Countdown');
        if (!el) return;
        const diff = DEALS_END_MS - Date.now();
        if (diff <= 0) {
            el.textContent = '12 Days of Deals: Ended';
            el.classList.remove('is-urgent');
            el.classList.add('is-ended');
            return;
        }
        const totalSec = Math.floor(diff / 1000);
        const days = Math.floor(totalSec / 86400);
        const hours = Math.floor((totalSec % 86400) / 3600);
        const mins = Math.floor((totalSec % 3600) / 60);
        const secs = totalSec % 60;
        const pad = (n) => String(n).padStart(2, '0');
        el.textContent = `12 Days of Deals: ${days}d ${pad(hours)}h ${pad(mins)}m ${pad(secs)}s left`;
        el.classList.remove('is-ended');
        el.classList.toggle('is-urgent', days < 3);
    }

    function maybeShowWhatsNewV210() {
        try {
            if (localStorage.getItem(WHATS_NEW_KEY) === '1') return;
        } catch {
            return;
        }
        const username = (typeof currentUser === 'string' && currentUser) || localStorage.getItem('codm_username') || '';
        if (!username) return;

        const modal = document.getElementById('changelogModal');
        const box = modal && modal.firstElementChild;
        if (!modal || !box) return;
        if (modal.style.display === 'flex' || modal.style.display === 'block') return;

        box.replaceChildren();

        const title = document.createElement('h3');
        title.textContent = "What's New in v2.1.0";
        title.style.marginTop = '0';

        const list = document.createElement('ul');
        list.style.cssText = 'text-align: left; padding-left: 18px; line-height: 1.55; margin: 12px 0 18px; font-size: 0.92rem;';
        const items = [
            'Removed hardcoded TURN credentials — voice/video calls now pre-warm ephemeral credentials via Worker.js.',
            'Share Mythic Free Trial rolls directly to Global Chat.',
            'Live 12 Days of Deals countdown in Season 11 Wishlist.',
            'Admin tab stays accessible even when the CCTV card is hidden, and Video Feed sits directly under Global Video Feed.',
            'English UI text polish across update notifications and controls.'
        ];
        items.forEach((msg) => {
            const li = document.createElement('li');
            li.textContent = msg;
            list.appendChild(li);
        });

        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.textContent = 'Got it!';
        closeBtn.style.cssText = 'width: 100%; background: #22d3ee; color: #0f172a; font-weight: 700; border: none; border-radius: 8px; padding: 10px 14px; cursor: pointer;';
        closeBtn.addEventListener('click', () => {
            try { localStorage.setItem(WHATS_NEW_KEY, '1'); } catch { /* ignore */ }
            if (typeof closeModal === 'function') closeModal('changelogModal');
            else modal.style.display = 'none';
        });

        box.append(title, list, closeBtn);
        try { localStorage.setItem(WHATS_NEW_KEY, '1'); } catch { /* ignore */ }
        modal.style.display = 'flex';
    }

    function bootV210() {
        updateDealsCountdown();
        setInterval(updateDealsCountdown, 1000);
        setTimeout(maybeShowWhatsNewV210, 4500);
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootV210);
    else bootV210();
})();