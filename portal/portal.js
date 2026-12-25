// Rivalines portal: log in, then choose whether to play production or the next version.
// The login information (token) is saved under the same localStorage key as the game screen (so after choosing, you can enter as is).
// The language follows the same rule as the game: the saved choice (localStorage `rivalines-lang` or ?lang=) → the browser's languages → English.
(() => {
  const SESSION = 'rivalines-v2-session'; // the same as in src/client/connection/net.ts
  const LAST = 'rivalines-last-env';
  const LANG_KEY = 'rivalines-lang';
  const ENVS = ['live', 'next'];
  const $ = (id) => document.getElementById(id);

  const TEXT = {
    en: {
      imgAlt: 'Rivalines: a pixel-art town with roads and houses',
      tag: 'Build transit. Grow cities. Outplay your rivals.',
      lang: 'Language',
      name: 'Name or email',
      password: 'Password',
      login: 'Log in',
      register: 'Sign up',
      terms: 'Terms of Service',
      privacy: 'Privacy Policy',
      manual: 'Manual',
      whatsnew: "What's New",
      hello: ', which world do you want to play?',
      liveTitle: 'Main World',
      liveDesc: 'Play alongside other players and keep your company and progress between sessions.',
      liveGo: 'Play in the Main World',
      nextTitle: 'Test World',
      beta: 'Test',
      nextDesc1: 'Try new features before release. ',
      nextDesc2: 'Data may be erased without notice',
      nextDesc3: ' (the Main World is not affected).',
      nextGo: 'Try the Test World',
      shared: 'Your account is shared, and your company data is separate for each world. You can choose again anytime from "Choose world" in the game.',
      regTitle: 'Sign up',
      regLead: 'You don’t need to give your real name.',
      regName: 'Name (2–16 characters: A–Z, a–z, 0–9, _)',
      regPw: 'Password (at least 6 characters)',
      regPw2: 'Password (again)',
      regNote1: 'Your name is visible to other players. Please do not use your real name.',
      regNote2: 'Save the recovery code you’ll see after signing up. You can use it to reset your password.',
      regMail: 'Email address',
      regNoteMail: 'We’ll send a confirmation code to this address. It is used only to confirm it’s you, to log in and to reset your password. Other players never see it.',
      mailNeeded: 'Enter your email address.',
      mcTitle: 'Enter the code',
      mcLead: 'We sent an email to {address}. Enter the 6-digit code from it within 30 minutes. If it doesn’t arrive, check your spam folder.',
      mcLabel: 'Confirmation code (6 digits)',
      forgot: 'Forgot your username or password?',
      oldBtn: "Play the old version",
      oldNote: "The old version (v1) no longer gets updates. Its accounts and companies are separate from this version.",
      rcTitle: 'Recovery code',
      rcLead: 'You’ll need your username and this code to reset your password. You’ll only see the code once. Write it down or save it in a password manager before closing this window.',
      rcCopy: 'Copy',
      rcSaved: 'I have saved the recovery code',
      rcClose: 'Continue',
      regNote3: 'One account per person.',
      regAgree: 'I agree to the',
      cancel: 'Cancel',
      regGo: 'Create account',
      badName: 'Enter a name of 2–16 characters using only A–Z, a–z, 0–9, or underscores (_).',
      shortPw: 'The password must be at least 6 characters.',
      pwMismatch: 'The passwords do not match.',
      logout: 'Log out',
      licenses: 'Licenses',
      watch: 'Watch the world being played (no account needed)',
      liveBtn: 'Watch the live stream (Twitch)',
      liveNote: 'Pressing this opens a Twitch player, and Twitch receives your connection details.',
      streamTitle: 'Live stream',
      streamNote: 'The Twitch player is shown here, and Twitch receives your connection details.',
      discord: 'Join our Discord',
      aboutTitle: 'What is Rivalines?',
      aboutP1: 'Rivalines is a free multiplayer transport game you can play in your browser. Run bus, rail and air services alongside other players in a shared world. As your network grows, watch new neighborhoods spring up around your stops and stations.',
      feat1: '<b>Build a network:</b> roads, tracks, signals, stations, depots and airports, with timetables and routes you design.',
      feat2: '<b>Grow towns:</b> better connections attract passengers and encourage new development around your stations.',
      feat3: '<b>Run a company:</b> earn fares, build hotels, malls and stadiums, take loans, buy rivals and watch your share price.',
      feat4: '<b>Compete live:</b> one shared world with rankings, auctions, partnerships and chat.',
      feat5: '<b>No install:</b> play in your browser on a PC or phone.',
      aboutP2: 'Available in English, Japanese, German, French, Spanish, Portuguese, Traditional Chinese (Taiwan), Korean and Thai. All names in the game are fictional.',
      checking: 'Checking…',
      down: '● Down (please try again in a little while)',
      up: '● Running',
      online: (n, max) => `Online ${n}${max ? '/' + max : ''}`,
      gameDate: (d) => `In-game ${d}`,
      version: (v) => `Version ${v}`,
      badResponse: 'The server response was not valid',
      failed: 'Failed.',
      noConnect: 'Cannot connect to the server.',
      captchaWait: 'Please complete the human check first.',
    },
    de: {
      imgAlt: 'Rivalines: eine Pixelart-Stadt mit Straßen und Häusern',
      tag: 'Verkehrsnetze bauen. Städte wachsen lassen. Die Rivalen ausstechen.',
      lang: 'Sprache',
      name: 'Name oder E-Mail',
      password: 'Passwort',
      login: 'Anmelden',
      register: 'Registrieren',
      terms: 'Nutzungsbedingungen',
      privacy: 'Datenschutzerklärung',
      manual: 'Handbuch',
      whatsnew: 'Neuigkeiten',
      hello: ', welche Welt möchtest du spielen?',
      liveTitle: 'Main World',
      liveDesc: 'Spiele mit anderen und behalte deine Firma und deinen Fortschritt.',
      liveGo: 'In der Hauptwelt spielen',
      nextTitle: 'Testwelt',
      beta: 'Test',
      nextDesc1: 'Probiere neue Funktionen vorab aus. ',
      nextDesc2: 'Daten können ohne Vorankündigung gelöscht werden',
      nextDesc3: ' (die Hauptwelt ist davon nicht betroffen).',
      nextGo: 'Testwelt ausprobieren',
      shared: 'Dein Konto gilt für beide Welten, die Firmendaten sind je Welt getrennt. Im Spiel kannst du jederzeit über „Welt wechseln“ neu wählen.',
      regTitle: 'Registrieren',
      regLead: 'Dein echter Name ist nicht nötig.',
      regName: 'Name (2–16 Zeichen: A–Z, a–z, 0–9, _)',
      regPw: 'Passwort (mindestens 6 Zeichen)',
      regPw2: 'Passwort (wiederholen)',
      regNote1: 'Dein Name ist für andere Spieler sichtbar. Bitte verwende nicht deinen echten Namen.',
      regNote2: 'Speichere den Code, der nach der Registrierung erscheint. Damit kannst du dein Passwort zurücksetzen.',
      regMail: 'E-Mail-Adresse',
      regNoteMail: 'Wir senden einen Bestätigungscode an diese Adresse. Sie dient nur zur Bestätigung, zur Anmeldung und zum Zurücksetzen des Passworts. Andere Spieler sehen sie nie.',
      mailNeeded: 'Gib deine E-Mail-Adresse ein.',
      mcTitle: 'Code eingeben',
      mcLead: 'Wir haben eine E-Mail an {address} gesendet. Gib den 6-stelligen Code innerhalb von 30 Minuten ein. Falls nichts ankommt, sieh im Spam-Ordner nach.',
      mcLabel: 'Bestätigungscode (6 Ziffern)',
      forgot: 'Benutzername oder Passwort vergessen?',
      oldBtn: "Alte Version spielen",
      oldNote: "Die alte Version (v1) wird nicht mehr aktualisiert. Konten und Unternehmen sind von dieser Version getrennt.",
      rcTitle: 'Wiederherstellungscode',
      rcLead: 'Mit deinem Benutzernamen und diesem Code kannst du dein Passwort zurücksetzen. Der Code wird nur einmal angezeigt. Schreib ihn auf oder speichere ihn in einem Passwortmanager, bevor du das Fenster schließt.',
      rcCopy: 'Kopieren',
      rcSaved: 'Ich habe den Wiederherstellungscode gespeichert',
      rcClose: 'Weiter',
      regNote3: 'Ein Konto pro Person.',
      regAgree: 'Ich stimme zu:',
      cancel: 'Abbrechen',
      regGo: 'Konto erstellen',
      badName: 'Gib einen Namen mit 2–16 Zeichen ein. Erlaubt sind A–Z, a–z, 0–9 und Unterstriche (_).',
      shortPw: 'Das Passwort muss mindestens 6 Zeichen lang sein.',
      pwMismatch: 'Die Passwörter stimmen nicht überein.',
      logout: 'Abmelden',
      licenses: 'Lizenzen',
      watch: 'Der laufenden Welt zuschauen (ohne Konto)',
      liveBtn: 'Live-Stream ansehen (Twitch)',
      liveNote: 'Beim Drücken öffnet sich ein Twitch-Player, und Twitch erhält deine Verbindungsdaten.',
      streamTitle: 'Live-Stream',
      streamNote: 'Hier wird der Twitch-Player gezeigt, und Twitch erhält deine Verbindungsdaten.',
      discord: 'Unserem Discord beitreten',
      aboutTitle: 'Was ist Rivalines?',
      aboutP1: 'In Rivalines führst du dein eigenes Verkehrsunternehmen. Spiele kostenlos im Browser und teile dir die Welt mit anderen Spielern. Richte Bus-, Bahn- und Fluglinien ein und sieh zu, wie rund um deine Haltestellen und Bahnhöfe neue Viertel entstehen.',
      feat1: '<b>Netz bauen:</b> Straßen, Gleise, Signale, Bahnhöfe, Depots und Flughäfen, mit Fahrplänen und Linien nach deinem Entwurf.',
      feat2: '<b>Städte entwickeln:</b> Gute Verbindungen locken Fahrgäste an. Rund um deine Bahnhöfe entstehen neue Gebäude.',
      feat3: '<b>Eine Firma führen:</b> Fahrgeld verdienen, Hotels, Einkaufszentren und Stadien bauen, Kredite aufnehmen, Rivalen kaufen und den Aktienkurs im Blick behalten.',
      feat4: '<b>Live konkurrieren:</b> eine gemeinsame Welt mit Ranglisten, Auktionen, Partnerschaften und Chat.',
      feat5: '<b>Keine Installation:</b> spiele im Browser auf PC oder Handy.',
      aboutP2: 'Verfügbar auf Englisch, Japanisch, Deutsch, Französisch, Spanisch, Portugiesisch, traditionellem Chinesisch (Taiwan), Koreanisch und Thailändisch. Alle Namen im Spiel sind frei erfunden.',
      checking: 'Wird geprüft …',
      down: '● Nicht erreichbar (bitte in Kürze erneut versuchen)',
      up: '● Läuft',
      online: (n, max) => `Online ${n}${max ? '/' + max : ''}`,
      gameDate: (d) => `Im Spiel ${d}`,
      version: (v) => `Version ${v}`,
      badResponse: 'Die Antwort des Servers war ungültig',
      failed: 'Fehlgeschlagen.',
      noConnect: 'Verbindung zum Server nicht möglich.',
      captchaWait: 'Bitte schließe zuerst die Prüfung ab, dass du ein Mensch bist.',
    },
    fr: {
      imgAlt: 'Rivalines : une ville en pixel art avec des routes et des maisons',
      tag: 'Construisez des réseaux. Faites grandir les villes. Battez vos rivaux.',
      lang: 'Langue',
      name: 'Nom ou e-mail',
      password: 'Mot de passe',
      login: 'Se connecter',
      register: "S'inscrire",
      terms: "Conditions d'utilisation",
      privacy: 'Politique de confidentialité',
      manual: 'Manuel',
      whatsnew: 'Nouveautés',
      hello: ', à quel monde voulez-vous jouer ?',
      liveTitle: 'Monde principal',
      liveDesc: 'Jouez avec les autres et retrouvez votre entreprise et votre progression à chaque connexion.',
      liveGo: 'Jouer dans le monde principal',
      nextTitle: 'Monde de test',
      beta: 'Test',
      nextDesc1: 'Essayez les nouveautés en avant-première. ',
      nextDesc2: 'Les données peuvent être effacées sans préavis',
      nextDesc3: " (le monde principal n'est pas touché).",
      nextGo: 'Essayer le monde de test',
      shared:
        'Votre compte est commun, et les données de votre entreprise sont séparées pour chaque monde. Vous pouvez rechoisir à tout moment avec « Changer de monde » dans le jeu.',
      regTitle: "S'inscrire",
      regLead: 'Votre vrai nom n’est pas nécessaire.',
      regName: 'Nom (2 à 16 caractères : A–Z, a–z, 0–9, _)',
      regPw: 'Mot de passe (6 caractères minimum)',
      regPw2: 'Mot de passe (confirmation)',
      regNote1: "Votre nom est visible des autres joueurs. N'utilisez pas votre vrai nom.",
      regNote2: 'Conservez le code de récupération qui s’affichera après l’inscription. Il permet de réinitialiser votre mot de passe.',
      regMail: 'Adresse e-mail',
      regNoteMail: 'Un code de confirmation sera envoyé à cette adresse. Elle sert uniquement à vous identifier, à vous connecter et à réinitialiser votre mot de passe. Les autres joueurs ne la voient jamais.',
      mailNeeded: 'Saisissez votre adresse e-mail.',
      mcTitle: 'Saisir le code',
      mcLead: 'Un e-mail a été envoyé à {address}. Saisissez le code à 6 chiffres dans les 30 minutes. S’il n’arrive pas, vérifiez vos courriers indésirables.',
      mcLabel: 'Code de confirmation (6 chiffres)',
      forgot: 'Pseudo ou mot de passe oublié ?',
      oldBtn: "Jouer à l’ancienne version",
      oldNote: "L’ancienne version (v1) n’est plus mise à jour. Ses comptes et ses entreprises sont distincts de cette version.",
      rcTitle: 'Code de récupération',
      rcLead: 'Votre pseudo et ce code permettent de réinitialiser votre mot de passe. Le code ne s’affichera qu’une fois. Notez-le ou enregistrez-le dans un gestionnaire de mots de passe avant de fermer cette fenêtre.',
      rcCopy: 'Copier',
      rcSaved: 'J\'ai enregistré le code de récupération',
      rcClose: 'Continuer',
      regNote3: 'Un compte par personne.',
      regAgree: "J'accepte les",
      cancel: 'Annuler',
      regGo: 'Créer le compte',
      badName: 'Saisissez un nom de 2 à 16 caractères en utilisant uniquement A–Z, a–z, 0–9 ou le tiret bas (_).',
      shortPw: 'Le mot de passe doit comporter au moins 6 caractères.',
      pwMismatch: 'Les mots de passe ne correspondent pas.',
      logout: 'Se déconnecter',
      licenses: 'Licences',
      watch: 'Regarder le monde en direct (sans compte)',
      liveBtn: 'Voir le direct (Twitch)',
      liveNote: 'Le bouton ouvre un lecteur Twitch, et Twitch reçoit vos informations de connexion.',
      streamTitle: 'Direct',
      streamNote: "Le lecteur Twitch s'affiche ici, et Twitch reçoit vos informations de connexion.",
      discord: 'Rejoindre notre Discord',
      aboutTitle: "Qu'est-ce que Rivalines ?",
      aboutP1: 'Dans Rivalines, gérez votre compagnie de transport dans un monde partagé avec d’autres joueurs. Ouvrez des lignes de bus, de train et d’avion et voyez de nouveaux quartiers se former autour de vos arrêts et de vos gares. Jouez gratuitement dans votre navigateur.',
      feat1: '<b>Bâtir un réseau :</b> routes, voies, signaux, gares, dépôts et aéroports, avec les horaires et les lignes que vous concevez.',
      feat2: '<b>Développez les villes :</b> de bonnes correspondances attirent les voyageurs et de nouveaux bâtiments apparaissent autour des gares.',
      feat3: '<b>Diriger une entreprise :</b> encaissez les recettes, construisez hôtels, centres commerciaux et stades, empruntez, rachetez vos rivaux et surveillez votre cours.',
      feat4: '<b>Se mesurer en direct :</b> un monde partagé avec classements, enchères, partenariats et chat.',
      feat5: '<b>Sans installation :</b> jouez dans votre navigateur, sur PC ou mobile.',
      aboutP2: 'Disponible en anglais, japonais, allemand, français, espagnol, portugais, chinois traditionnel (Taïwan), coréen et thaï. Tous les noms du jeu sont fictifs.',
      checking: 'Vérification…',
      down: '● Hors service (réessayez dans un moment)',
      up: '● En service',
      online: (n, max) => `En ligne ${n}${max ? '/' + max : ''}`,
      gameDate: (d) => `Dans le jeu ${d}`,
      version: (v) => `Version ${v}`,
      badResponse: "La réponse du serveur n'est pas valide",
      failed: 'Échec.',
      noConnect: 'Impossible de se connecter au serveur.',
      captchaWait: "Veuillez d'abord terminer la vérification humaine.",
    },
    es: {
      imgAlt: 'Rivalines: una ciudad en pixel art con carreteras y casas',
      tag: 'Construye redes de transporte. Haz crecer tus ciudades. Supera a tus rivales.',
      lang: 'Idioma',
      name: 'Nombre o correo electrónico',
      password: 'Contraseña',
      login: 'Iniciar sesión',
      register: 'Registrarse',
      terms: 'Condiciones de uso',
      privacy: 'Política de privacidad',
      manual: 'Manual',
      whatsnew: 'Novedades',
      hello: ', ¿en qué mundo quieres jugar?',
      liveTitle: 'Mundo principal',
      liveDesc: 'Juega con otras personas y conserva tu empresa y tus avances entre partidas.',
      liveGo: 'Jugar en el Mundo principal',
      nextTitle: 'Mundo de prueba',
      beta: 'Prueba',
      nextDesc1: 'Prueba las novedades antes de su lanzamiento. ',
      nextDesc2: 'Los datos pueden borrarse sin previo aviso',
      nextDesc3: ' (esto no afecta al Mundo principal).',
      nextGo: 'Probar el Mundo de prueba',
      shared:
        'Tu cuenta es la misma en ambos mundos, pero los datos de tu empresa son independientes en cada uno. Puedes volver a elegir en cualquier momento desde "Elegir mundo" dentro del juego.',
      regTitle: 'Registrarse',
      regLead: 'No necesitas dar tu nombre real.',
      regName: 'Nombre (2–16 caracteres: A–Z, a–z, 0–9, _)',
      regPw: 'Contraseña (mínimo 6 caracteres)',
      regPw2: 'Contraseña (repetir)',
      regNote1: 'Tu nombre es visible para otros jugadores. No uses tu nombre real.',
      regNote2: 'Guarda el código de recuperación que aparecerá al registrarte. Te servirá para restablecer tu contraseña.',
      regMail: 'Correo electrónico',
      regNoteMail: 'Enviaremos un código de confirmación a esta dirección. Solo se usa para verificar tu identidad, iniciar sesión y restablecer la contraseña. Los demás jugadores nunca la ven.',
      mailNeeded: 'Introduce tu correo electrónico.',
      mcTitle: 'Introduce el código',
      mcLead: 'Hemos enviado un correo a {address}. Introduce el código de 6 dígitos en un plazo de 30 minutos. Si no llega, revisa la carpeta de spam.',
      mcLabel: 'Código de confirmación (6 dígitos)',
      forgot: '¿Olvidaste tu usuario o contraseña?',
      oldBtn: "Jugar a la versión anterior",
      oldNote: "La versión anterior (v1) ya no recibe actualizaciones. Sus cuentas y empresas son independientes de esta versión.",
      rcTitle: 'Código de recuperación',
      rcLead: 'Para restablecer tu contraseña necesitas tu nombre de usuario y este código. Solo se mostrará una vez. Anótalo o guárdalo en un gestor de contraseñas antes de cerrar la ventana.',
      rcCopy: 'Copiar',
      rcSaved: 'He guardado el código de recuperación',
      rcClose: 'Continuar',
      regNote3: 'Una cuenta por persona.',
      regAgree: 'Acepto los',
      cancel: 'Cancelar',
      regGo: 'Crear cuenta',
      badName: 'Escribe un nombre de 2 a 16 caracteres usando solo A–Z, a–z, 0–9 o el guion bajo (_).',
      shortPw: 'La contraseña debe tener al menos 6 caracteres.',
      pwMismatch: 'Las contraseñas no coinciden.',
      logout: 'Cerrar sesión',
      licenses: 'Licencias',
      watch: 'Ver la partida en directo (sin necesidad de cuenta)',
      liveBtn: 'Ver el directo (Twitch)',
      liveNote: 'Al pulsarlo se abre un reproductor de Twitch, y Twitch recibe los datos de tu conexión.',
      streamTitle: 'Directo',
      streamNote: 'Aquí se muestra el reproductor de Twitch, y Twitch recibe los datos de tu conexión.',
      discord: 'Unirse a nuestro Discord',
      aboutTitle: '¿Qué es Rivalines?',
      aboutP1: 'En Rivalines diriges una empresa de transporte en un mundo que compartes con otros jugadores. Abre líneas de autobús, tren y avión y observa cómo surgen nuevos barrios junto a tus paradas y estaciones. Juega gratis en el navegador.',
      feat1: '<b>Construye una red:</b> carreteras, vías, señales, estaciones, depósitos y aeropuertos, con horarios y líneas diseñados por ti.',
      feat2: '<b>Haz crecer las ciudades:</b> las buenas conexiones atraen pasajeros y favorecen la construcción cerca de las estaciones.',
      feat3: '<b>Dirige una empresa:</b> cobra tarifas, construye hoteles, centros comerciales y estadios, solicita préstamos, compra a tus rivales y vigila tu cotización.',
      feat4: '<b>Compite en directo:</b> un mundo compartido con clasificaciones, subastas, alianzas y chat.',
      feat5: '<b>Sin instalación:</b> juega en el navegador, en PC o móvil.',
      aboutP2: 'Disponible en inglés, japonés, alemán, francés, español, portugués, chino tradicional (Taiwán), coreano y tailandés. Todos los nombres del juego son ficticios.',
      checking: 'Comprobando…',
      down: '● Fuera de servicio (inténtalo de nuevo en un momento)',
      up: '● En funcionamiento',
      online: (n, max) => `En línea ${n}${max ? '/' + max : ''}`,
      gameDate: (d) => `Fecha del juego ${d}`,
      version: (v) => `Versión ${v}`,
      badResponse: 'La respuesta del servidor no es válida',
      failed: 'Ha fallado.',
      noConnect: 'No se puede conectar con el servidor.',
      captchaWait: 'Completa primero la verificación humana.',
    },
    pt: {
      imgAlt: 'Rivalines: uma cidade em pixel art com ruas e casas',
      tag: 'Construa redes de transporte. Faça suas cidades crescerem. Supere seus rivais.',
      lang: 'Idioma',
      name: 'Nome ou e-mail',
      password: 'Senha',
      login: 'Entrar',
      register: 'Cadastrar-se',
      terms: 'Termos de Uso',
      privacy: 'Política de Privacidade',
      manual: 'Manual',
      whatsnew: 'Novidades',
      hello: ', em qual mundo você quer jogar?',
      liveTitle: 'Mundo Principal',
      liveDesc: 'Jogue com outras pessoas e mantenha sua empresa e seu progresso entre as partidas.',
      liveGo: 'Jogar no Mundo Principal',
      nextTitle: 'Mundo de Teste',
      beta: 'Teste',
      nextDesc1: 'Experimente as novidades antes do lançamento. ',
      nextDesc2: 'Os dados podem ser apagados sem aviso prévio',
      nextDesc3: ' (o Mundo Principal não é afetado).',
      nextGo: 'Testar o Mundo de Teste',
      shared:
        'Sua conta é a mesma nos dois mundos, mas os dados da sua empresa são separados em cada um. Você pode escolher de novo a qualquer momento em "Escolher mundo", dentro do jogo.',
      regTitle: 'Cadastrar-se',
      regLead: 'Não é necessário informar seu nome verdadeiro.',
      regName: 'Nome (2 a 16 caracteres: A–Z, a–z, 0–9, _)',
      regPw: 'Senha (mínimo de 6 caracteres)',
      regPw2: 'Senha (confirmar)',
      regNote1: 'Seu nome é visível para outros jogadores. Não use seu nome verdadeiro.',
      regNote2: 'Guarde o código de recuperação que aparecerá após o cadastro. Com ele, você pode redefinir sua senha.',
      regMail: 'E-mail',
      regNoteMail: 'Enviaremos um código de confirmação para este endereço. Ele é usado apenas para confirmar sua identidade, entrar e redefinir a senha. Os outros jogadores nunca o veem.',
      mailNeeded: 'Digite seu e-mail.',
      mcTitle: 'Digite o código',
      mcLead: 'Enviamos um e-mail para {address}. Digite o código de 6 dígitos em até 30 minutos. Se ele não chegar, verifique a pasta de spam.',
      mcLabel: 'Código de confirmação (6 dígitos)',
      forgot: 'Esqueceu seu usuário ou senha?',
      oldBtn: "Jogar a versão antiga",
      oldNote: "A versão antiga (v1) não recebe mais atualizações. As contas e empresas dela são separadas desta versão.",
      rcTitle: 'Código de recuperação',
      rcLead: 'Use seu nome de usuário e este código para redefinir a senha. O código só aparece uma vez. Antes de fechar a janela, anote-o ou salve-o em um gerenciador de senhas.',
      rcCopy: 'Copiar',
      rcSaved: 'Salvei o código de recuperação',
      rcClose: 'Continuar',
      regNote3: 'Uma conta por pessoa.',
      regAgree: 'Eu aceito os',
      cancel: 'Cancelar',
      regGo: 'Criar conta',
      badName: 'Digite um nome de 2 a 16 caracteres usando apenas A–Z, a–z, 0–9 ou o sublinhado (_).',
      shortPw: 'A senha deve ter pelo menos 6 caracteres.',
      pwMismatch: 'As senhas não coincidem.',
      logout: 'Sair',
      licenses: 'Licenças',
      watch: 'Assistir à partida em andamento (sem necessidade de conta)',
      liveBtn: 'Ver a transmissão ao vivo (Twitch)',
      liveNote: 'Ao tocar, abre-se um player da Twitch, e a Twitch recebe os dados da sua conexão.',
      streamTitle: 'Ao vivo',
      streamNote: 'O player da Twitch é mostrado aqui, e a Twitch recebe os dados da sua conexão.',
      discord: 'Entrar no nosso Discord',
      aboutTitle: 'O que é o Rivalines?',
      aboutP1: 'Em Rivalines, você administra uma empresa de transportes em um mundo compartilhado com outros jogadores. Crie linhas de ônibus, trem e avião e veja novos bairros surgirem ao redor dos pontos e estações. Jogue de graça no navegador.',
      feat1: '<b>Construa uma rede:</b> ruas, trilhos, sinais, estações, garagens e aeroportos, com horários e linhas que você mesmo projeta.',
      feat2: '<b>Desenvolva as cidades:</b> boas conexões atraem passageiros e incentivam novas construções perto das estações.',
      feat3: '<b>Administre uma empresa:</b> receba tarifas, construa hotéis, shoppings e estádios, faça empréstimos, compre rivais e acompanhe o valor das suas ações.',
      feat4: '<b>Compita em tempo real:</b> um mundo compartilhado com rankings, leilões, parcerias e chat.',
      feat5: '<b>Sem instalação:</b> jogue no navegador, no PC ou no celular.',
      aboutP2: 'Disponível em inglês, japonês, alemão, francês, espanhol, português, chinês tradicional (Taiwan), coreano e tailandês. Todos os nomes do jogo são fictícios.',
      checking: 'Verificando…',
      down: '● Fora do ar (tente novamente em breve)',
      up: '● Em funcionamento',
      online: (n, max) => `Online ${n}${max ? '/' + max : ''}`,
      gameDate: (d) => `Data no jogo ${d}`,
      version: (v) => `Versão ${v}`,
      badResponse: 'A resposta do servidor não é válida',
      failed: 'Falhou.',
      noConnect: 'Não foi possível conectar ao servidor.',
      captchaWait: 'Conclua primeiro a verificação de que você não é um robô.',
    },
    ja: {
      imgAlt: 'Rivalines: 道路と家が並ぶ、ドット絵の街',
      tag: '路線を築き、街を育て、ライバル会社と競い合う。',
      lang: '言語',
      name: '名前またはメールアドレス',
      password: 'パスワード',
      login: 'ログイン',
      register: '新規登録',
      terms: '利用規約',
      privacy: 'プライバシーポリシー',
      manual: 'マニュアル',
      whatsnew: '更新情報',
      hello: ' さん、プレイするワールドを選択してください。',
      liveTitle: 'メインワールド',
      liveDesc: 'みんなで遊ぶワールドです。会社や街のデータは保存され、次回も続きから遊べます。',
      liveGo: 'メインワールドでプレイ',
      nextTitle: 'テストワールド',
      beta: 'テスト',
      nextDesc1: '開発中の新機能をひと足先に試せます。<br>',
      nextDesc2: 'テストのため、予告なくデータをリセットする場合があります。',
      nextDesc3: '<br>メインワールドのデータには影響しません。',
      nextGo: 'テストワールドでプレイ',
      shared:
        'アカウントは両ワールドで共通ですが、会社のデータやゲームの進行状況はワールドごとに独立しています。<br>ワールドはゲーム内の「ワールド選択」から、いつでも切り替えられます。',
      regTitle: '新規登録',
      regLead: '登録に本名は必要ありません。',
      regName: '名前(半角英数字と「_」で2〜16文字)',
      regPw: 'パスワード(6文字以上)',
      regPw2: 'パスワード(確認用)',
      regNote1: '名前は、ほかのプレイヤーにも見えます。本名は使わないでください。',
      regNote2: '登録後に表示される復旧コードを保存してください。パスワードを忘れたときに使います。',
      regMail: 'メールアドレス',
      regNoteMail: '入力したメールアドレスに、確認コードを送ります。アドレスは本人の確認・ログイン・パスワードの再設定だけに使い、ほかのプレイヤーには見せません。',
      mailNeeded: 'メールアドレスを入力してください',
      mcTitle: '確認コードを入力',
      mcLead: '{address} にメールを送りました。届いた6桁の確認コードを、30分以内に入力してください。届かない場合は、迷惑メールフォルダも確認してください。',
      mcLabel: '確認コード(6桁)',
      forgot: '名前やパスワードを忘れた方へ',
      oldBtn: "旧バージョンでプレイ",
      oldNote: "旧バージョン(v1)の更新は終了しました。アカウントと会社のデータは、このバージョンとは別です。",
      rcTitle: '復旧コード',
      rcLead: 'パスワードの再設定には、名前とこのコードが必要です。コードは一度しか表示されません。画面を閉じる前に、メモを取るかパスワード管理アプリに保存してください。',
      rcCopy: 'コピー',
      rcSaved: '復旧コードを保存しました',
      rcClose: '続ける',
      regNote3: 'アカウントは、1人につき1つです。',
      regAgree: '次に同意します:',
      cancel: 'キャンセル',
      regGo: '登録する',
      badName: '半角英数字とアンダースコア(_)で名前を2〜16文字にしてください。',
      shortPw: 'パスワードは6文字以上です',
      pwMismatch: 'パスワードが一致しません',
      logout: 'ログアウト',
      licenses: 'ライセンス',
      watch: 'いまのプレイ画面を見る(登録なしで見られます)',
      liveBtn: 'いまの配信を見る(Twitch)',
      liveNote: '押すと Twitch の再生画面が開き、Twitch にも接続情報が送られます。',
      streamTitle: 'いまの配信',
      streamNote: 'ここに Twitch の再生画面が表示され、Twitch にも接続情報が送られます。',
      discord: 'Discord に参加する(質問・交流)',
      aboutTitle: 'Rivalines とは',
      aboutP1: 'Rivalines は、ブラウザで無料で遊べる交通経営・街づくりゲームです。ほかのプレイヤーと同じワールドで、自分の交通会社を経営します。<br><br>バスや鉄道、飛行機の路線を開くと、駅や停留所の周りに人が集まり、街並みが少しずつ変わっていきます。',
      feat1: '<b>交通網をつくる</b><br>道路や線路を引き、駅や空港を建てます。信号や車両基地の配置から、路線や時刻表まで自分で決められます。',
      feat2: '<b>街を育てる</b><br>移動が便利になると乗客が増え、駅の周りに新しい建物が並びます。',
      feat3: '<b>会社を経営する</b><br>運賃収入でホテルや商業施設、スタジアムを建てたり、融資を受けて競合会社を買収したりできます。会社の価値や株価にも注目しましょう。',
      feat4:
        '<b>世界中のプレイヤーと競う</b><br>すべてのプレイヤーが同じワールドを共有するリアルタイムのマルチプレイ。ランキングや競売、企業間の提携、チャットを通じて、ほかのプレイヤーとの交流や競争を楽しめます。',
      feat5: '<b>すぐに始められる</b><br>インストールは不要。パソコンでもスマートフォンでも、ブラウザからそのままプレイできます。',
      aboutP2: '日本語・英語・ドイツ語・フランス語・スペイン語・ポルトガル語・繁体字中国語（台湾）・韓国語・タイ語に対応しています。なお、ゲーム内に登場する名称や企業などは、すべて架空のものです。',
      checking: '確認中…',
      down: '● 停止中(しばらくしてからお試しください)',
      up: '● 稼働中',
      online: (n, max) => `オンライン ${n}${max ? '/' + max : ''}人`,
      gameDate: (d) => `ゲーム内日付 ${d}`,
      version: (v) => `バージョン ${v}`,
      badResponse: 'サーバーの応答が正しくありません',
      failed: '処理に失敗しました。もう一度お試しください',
      noConnect: 'サーバーに接続できません',
      captchaWait: '先に画面に表示されている認証を完了してください',
    },
    'zh-TW': {
      lang: "語言",
      imgAlt: "像素風格的 Rivalines 街景，有道路和房屋",
      tag: "串聯城鎮，打造比對手更便利的交通網。",
      name: '名稱或電子郵件',
      password: "密碼",
      login: "登入",
      register: "註冊",
      regTitle: "註冊",
      terms: "服務條款",
      privacy: "隱私權政策",
      manual: "遊戲指南",
      whatsnew: "更新資訊",
      hello: "，想在哪個世界遊玩？",
      liveTitle: "主世界",
      liveDesc: "和其他玩家一起經營公司。下次登入時，可以接著上次的進度繼續玩。",
      liveGo: "進入主世界",
      nextTitle: "測試世界",
      beta: "測試",
      nextDesc1: "搶先體驗新功能。",
      nextDesc2: "資料可能會在未事先通知的情況下重設",
      nextDesc3: "，不影響主世界。",
      nextGo: "進入測試世界",
      shared: "兩個世界共用同一個帳號，但公司資料各自獨立。隨時可從遊戲內的「選擇世界」切換。",
      regLead: '註冊不需要真實姓名。',
      regName: '使用者名稱（2～16 個字元：A–Z、a–z、0–9、_）',
      regPw: "密碼（至少 6 個字元）",
      regPw2: "再次輸入密碼",
      regNote1: "其他玩家看得到你的名稱，請勿使用真實姓名。",
      regNote2: "註冊完成後請保存復原碼，以便日後重設密碼。",
      regMail: '電子郵件',
      regNoteMail: '我們會將驗證碼寄到這個信箱。信箱僅用於確認身分、登入與重設密碼，其他玩家不會看到。',
      mailNeeded: '請輸入電子郵件。',
      mcTitle: '輸入驗證碼',
      mcLead: '已寄信到 {address}。請在 30 分鐘內輸入信中的 6 位數驗證碼。若未收到，請查看垃圾郵件匣。',
      mcLabel: '驗證碼（6 位數）',
      forgot: "忘記使用者名稱或密碼？",
      oldBtn: "遊玩舊版",
      oldNote: "舊版（v1）已停止更新。帳號與公司資料和目前版本分開。",
      rcTitle: "復原碼",
      rcLead: "重設密碼時需要使用者名稱和這組復原碼。復原碼只會顯示一次，請在關閉視窗前抄下來或存入密碼管理工具。",
      rcCopy: "複製",
      rcSaved: "我已保存復原碼",
      rcClose: "繼續",
      regNote3: "每人限用一個帳號。",
      regAgree: "我同意",
      cancel: "取消",
      regGo: "建立帳號",
      badName: '請輸入 2～16 個字元的名稱，只能使用 A–Z、a–z、0–9 或底線（_）。',
      shortPw: "密碼至少要有 6 個字元。",
      pwMismatch: "兩次輸入的密碼不一致。",
      logout: "登出",
      licenses: "授權資訊",
      watch: "旁觀遊戲（免註冊）",
      liveBtn: "觀看 Twitch 直播",
      liveNote: "點選後會開啟 Twitch 播放器，並將連線資訊傳給 Twitch。",
      streamTitle: "直播",
      streamNote: "這裡會顯示 Twitch 播放器，Twitch 也會收到你的連線資訊。",
      discord: "加入 Discord",
      aboutTitle: "Rivalines 是什麼？",
      aboutP1: "Rivalines 是免費的多人交通經營網頁遊戲。和其他玩家在同一個世界裡經營公車、鐵路和航空路線，看看車站周圍如何發展成新的街區。",
      feat1: "<b>規劃交通網：</b>鋪設道路和鐵軌，興建車站與機場，安排路線和時刻表。",
      feat2: "<b>帶動發展：</b>交通越便利，乘客越多，車站周圍也會出現新建築。",
      feat3: "<b>經營公司：</b>用票款收入投資飯店和商場，申請貸款、收購對手，留意股價走勢。",
      feat4: "<b>即時競爭：</b>查看排行榜、參加競標，也能和其他玩家合作或聊天。",
      feat5: '<b>免安裝：</b>電腦、手機都能用瀏覽器直接玩。',
      aboutP2: "提供 9 種語言。遊戲中的名稱均為虛構。",
      checking: "確認中…",
      down: "● 暫停服務，請稍後再試",
      up: "● 運作中",
      online: (n, max) => `線上人數 ${n}${max ? '/' + max : ''}`,
      gameDate: (d) => `遊戲日期 ${d}`,
      version: (v) => `版本 ${v}`,
      badResponse: "伺服器回應異常",
      failed: "操作失敗。",
      noConnect: "無法連線至伺服器。",
      captchaWait: "請先完成人機驗證。",
    },
    'ko': {
      lang: "언어",
      imgAlt: "도로와 집이 있는 Rivalines 픽셀 마을",
      tag: "교통망을 넓히고 도시를 키워 경쟁사를 앞서세요.",
      name: '이름 또는 이메일',
      password: "비밀번호",
      login: "로그인",
      register: "회원 가입",
      regTitle: "회원 가입",
      terms: "이용 약관",
      privacy: "개인정보 처리방침",
      manual: "게임 설명서",
      whatsnew: "업데이트 소식",
      hello: " 님, 어느 월드에서 플레이할까요?",
      liveTitle: "메인 월드",
      liveDesc: "다른 플레이어와 함께 회사를 운영하세요. 다음에도 이어서 플레이할 수 있습니다.",
      liveGo: "메인 월드 입장",
      nextTitle: "테스트 월드",
      beta: "테스트",
      nextDesc1: "새 기능을 미리 체험하세요. ",
      nextDesc2: "예고 없이 데이터가 초기화될 수 있습니다",
      nextDesc3: ". 메인 월드에는 영향이 없습니다.",
      nextGo: "테스트 월드 입장",
      shared: "두 월드에서 같은 계정을 사용하지만 회사 정보는 따로 저장됩니다. 게임 내 ‘월드 선택’에서 언제든 바꿀 수 있습니다.",
      regLead: '실명은 필요 없습니다.',
      regName: '사용자 이름 (2~16자: A–Z, a–z, 0–9, _)',
      regPw: "비밀번호 (6자 이상)",
      regPw2: "비밀번호 확인",
      regNote1: "다른 플레이어에게 보이는 이름이니 실명은 사용하지 마세요.",
      regNote2: "가입 후 표시되는 복구 코드를 보관하세요. 비밀번호를 재설정할 때 필요합니다.",
      regMail: '이메일 주소',
      regNoteMail: '입력한 주소로 인증 코드를 보냅니다. 이메일은 본인 확인, 로그인, 비밀번호 재설정에만 사용하며 다른 플레이어에게는 보이지 않습니다.',
      mailNeeded: '이메일 주소를 입력해 주세요.',
      mcTitle: '인증 코드 입력',
      mcLead: '{address}(으)로 이메일을 보냈습니다. 30분 안에 6자리 인증 코드를 입력해 주세요. 도착하지 않으면 스팸함도 확인해 주세요.',
      mcLabel: '인증 코드(6자리)',
      forgot: "사용자 이름이나 비밀번호를 잊으셨나요?",
      oldBtn: "이전 버전 플레이",
      oldNote: "이전 버전(v1)은 더 이상 업데이트되지 않습니다. 계정과 회사 데이터는 현재 버전과 별개입니다.",
      rcTitle: "복구 코드",
      rcLead: "비밀번호를 재설정하려면 사용자 이름과 이 코드가 필요합니다. 코드는 한 번만 표시되니 창을 닫기 전에 적어 두거나 비밀번호 관리 앱에 저장하세요.",
      rcCopy: "복사",
      rcSaved: "복구 코드를 저장했습니다",
      rcClose: "계속",
      regNote3: "계정은 한 사람당 하나만 만들 수 있습니다.",
      regAgree: "동의합니다:",
      cancel: "취소",
      regGo: "계정 만들기",
      badName: 'A–Z, a–z, 0–9, 밑줄(_)만 사용해 이름을 2~16자로 입력하세요.',
      shortPw: "비밀번호는 6자 이상이어야 합니다.",
      pwMismatch: "비밀번호가 일치하지 않습니다.",
      logout: "로그아웃",
      licenses: "라이선스",
      watch: "월드 둘러보기 (계정 불필요)",
      liveBtn: "Twitch 생방송 보기",
      liveNote: "누르면 Twitch 플레이어가 열리고 접속 정보가 Twitch에 전달됩니다.",
      streamTitle: "생방송",
      streamNote: "여기에 Twitch 플레이어가 표시되며 접속 정보가 Twitch에 전달됩니다.",
      discord: "Discord 참여",
      aboutTitle: "Rivalines 소개",
      aboutP1: "Rivalines는 브라우저에서 무료로 즐기는 멀티플레이 교통 경영 게임입니다. 다른 플레이어와 같은 세계에서 버스, 철도, 항공 노선을 운영하며 역 주변이 발전하는 모습을 지켜보세요.",
      feat1: "<b>교통망 구축</b> 도로와 선로를 놓고 역과 공항을 지어 노선과 시간표를 설계하세요.",
      feat2: "<b>도시 성장</b> 교통이 편리해지면 승객이 늘고 역 주변에 새 건물이 들어섭니다.",
      feat3: "<b>회사 경영</b> 운임 수입으로 호텔과 쇼핑몰을 짓고 대출과 인수를 활용하며 주가를 살펴보세요.",
      feat4: "<b>실시간 경쟁</b> 순위와 경매를 확인하고 다른 플레이어와 협력하거나 대화하세요.",
      feat5: '<b>설치 없이 플레이</b> PC나 휴대폰의 브라우저에서 바로 즐기세요.',
      aboutP2: "9개 언어를 지원합니다. 게임에 나오는 이름은 모두 가상입니다.",
      checking: "확인 중…",
      down: "● 접속 불가 (잠시 후 다시 시도하세요)",
      up: "● 운영 중",
      online: (n, max) => `접속자 ${n}${max ? '/' + max : ''}`,
      gameDate: (d) => `게임 날짜 ${d}`,
      version: (v) => `버전 ${v}`,
      badResponse: "서버 응답이 올바르지 않습니다",
      failed: "실패했습니다.",
      noConnect: "서버에 연결할 수 없습니다.",
      captchaWait: "먼저 사람인지 확인해 주세요.",
    },
    'th': {
      lang: "ภาษา",
      imgAlt: "เมืองพิกเซลใน Rivalines ที่มีถนนและบ้านเรือน",
      tag: "เชื่อมเส้นทาง สร้างเมืองให้เติบโต แซงหน้าคู่แข่ง",
      name: 'ชื่อหรืออีเมล',
      password: "รหัสผ่าน",
      login: "เข้าสู่ระบบ",
      register: "สมัครสมาชิก",
      regTitle: "สมัครสมาชิก",
      terms: "ข้อกำหนดการใช้บริการ",
      privacy: "นโยบายความเป็นส่วนตัว",
      manual: "คู่มือการเล่น",
      whatsnew: "ข่าวอัปเดต",
      hello: " คุณอยากเล่นในโลกไหน",
      liveTitle: "โลกหลัก",
      liveDesc: "บริหารบริษัทไปพร้อมกับผู้เล่นคนอื่น ระบบจะบันทึกความคืบหน้าให้คุณกลับมาเล่นต่อได้",
      liveGo: "เข้าโลกหลัก",
      nextTitle: "โลกทดสอบ",
      beta: "ทดสอบ",
      nextDesc1: "ลองใช้ฟีเจอร์ใหม่ก่อนใคร ",
      nextDesc2: "ข้อมูลอาจถูกรีเซ็ตโดยไม่แจ้งล่วงหน้า",
      nextDesc3: " โดยไม่กระทบโลกหลัก",
      nextGo: "เข้าโลกทดสอบ",
      shared: "ทั้งสองโลกใช้บัญชีเดียวกัน แต่แยกข้อมูลบริษัทออกจากกัน สลับได้ทุกเมื่อที่เมนู “เลือกโลก” ในเกม",
      regLead: 'ไม่ต้องใช้ชื่อจริง',
      regName: 'ชื่อผู้ใช้ (2–16 ตัว: A–Z, a–z, 0–9, _)',
      regPw: "รหัสผ่าน (อย่างน้อย 6 ตัว)",
      regPw2: "ยืนยันรหัสผ่าน",
      regNote1: "ผู้เล่นคนอื่นจะเห็นชื่อของคุณ โปรดอย่าใช้ชื่อจริง",
      regNote2: "เก็บรหัสกู้คืนที่แสดงหลังสมัครไว้ใช้ตั้งรหัสผ่านใหม่",
      regMail: 'อีเมล',
      regNoteMail: 'เราจะส่งรหัสยืนยันไปที่อีเมลนี้ อีเมลใช้สำหรับยืนยันตัวตน เข้าสู่ระบบ และตั้งรหัสผ่านใหม่เท่านั้น ผู้เล่นอื่นจะไม่เห็น',
      mailNeeded: 'กรอกอีเมล',
      mcTitle: 'ใส่รหัสยืนยัน',
      mcLead: 'ส่งอีเมลไปที่ {address} แล้ว ใส่รหัส 6 หลักภายใน 30 นาที หากไม่ได้รับ โปรดดูในโฟลเดอร์สแปม',
      mcLabel: 'รหัสยืนยัน (6 หลัก)',
      forgot: "ลืมชื่อผู้ใช้หรือรหัสผ่านใช่ไหม",
      oldBtn: "เล่นเวอร์ชันเก่า",
      oldNote: "เวอร์ชันเก่า (v1) จะไม่มีการอัปเดตอีก บัญชีและข้อมูลบริษัทแยกจากเวอร์ชันนี้",
      rcTitle: "รหัสกู้คืน",
      rcLead: "ต้องใช้ชื่อผู้ใช้และรหัสนี้เพื่อตั้งรหัสผ่านใหม่ รหัสจะแสดงเพียงครั้งเดียว โปรดจดไว้หรือบันทึกในแอปจัดการรหัสผ่านก่อนปิดหน้าต่าง",
      rcCopy: "คัดลอก",
      rcSaved: "ฉันบันทึกรหัสกู้คืนแล้ว",
      rcClose: "ดำเนินการต่อ",
      regNote3: "ใช้ได้คนละหนึ่งบัญชีเท่านั้น",
      regAgree: "ฉันยอมรับ",
      cancel: "ยกเลิก",
      regGo: "สร้างบัญชี",
      badName: 'กรอกชื่อผู้ใช้ 2–16 ตัว โดยใช้เฉพาะ A–Z, a–z, 0–9 หรือขีดล่าง (_)',
      shortPw: "รหัสผ่านต้องมีอย่างน้อย 6 ตัว",
      pwMismatch: "รหัสผ่านไม่ตรงกัน",
      logout: "ออกจากระบบ",
      licenses: "ใบอนุญาต",
      watch: "ชมโลกในเกมโดยไม่ต้องสมัคร",
      liveBtn: "ชมถ่ายทอดสดทาง Twitch",
      liveNote: "เมื่อกด เครื่องเล่น Twitch จะเปิดขึ้นและ Twitch จะได้รับข้อมูลการเชื่อมต่อของคุณ",
      streamTitle: "ถ่ายทอดสด",
      streamNote: "เครื่องเล่น Twitch จะแสดงที่นี่ และ Twitch จะได้รับข้อมูลการเชื่อมต่อของคุณ",
      discord: "เข้าร่วม Discord",
      aboutTitle: "Rivalines คืออะไร",
      aboutP1: "Rivalines เป็นเกมบริหารการขนส่งแบบหลายผู้เล่นที่เล่นฟรีบนเบราว์เซอร์ เปิดเส้นทางรถโดยสาร รถไฟ และเครื่องบินในโลกร่วมกับผู้เล่นคนอื่น แล้วดูชุมชนรอบสถานีเติบโต",
      feat1: "<b>วางเครือข่าย</b> สร้างถนน ราง สถานี และสนามบิน พร้อมกำหนดเส้นทางและตารางเดินรถ",
      feat2: "<b>พัฒนาเมือง</b> การเดินทางที่สะดวกดึงดูดผู้โดยสารและทำให้เกิดอาคารใหม่รอบสถานี",
      feat3: "<b>บริหารบริษัท</b> นำค่าโดยสารไปลงทุนในโรงแรมและห้าง กู้เงิน ซื้อกิจการคู่แข่ง และติดตามราคาหุ้น",
      feat4: "<b>แข่งขันแบบเรียลไทม์</b> ดูอันดับ ร่วมประมูล จับมือกับผู้เล่นอื่นหรือพูดคุยกัน",
      feat5: '<b>ไม่ต้องติดตั้ง</b> เล่นผ่านเบราว์เซอร์ได้ทั้งคอมพิวเตอร์และมือถือ',
      aboutP2: "รองรับ 9 ภาษา ชื่อทั้งหมดในเกมเป็นชื่อสมมติ",
      checking: "กำลังตรวจสอบ…",
      down: "● ปิดให้บริการชั่วคราว โปรดลองอีกครั้ง",
      up: "● เปิดให้บริการ",
      online: (n, max) => `ออนไลน์ ${n}${max ? '/' + max : ''}`,
      gameDate: (d) => `วันที่ในเกม ${d}`,
      version: (v) => `เวอร์ชัน ${v}`,
      badResponse: "เซิร์ฟเวอร์ตอบกลับไม่ถูกต้อง",
      failed: "ไม่สำเร็จ",
      noConnect: "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้",
      captchaWait: "โปรดยืนยันก่อนว่าคุณไม่ใช่บอต",
    },
  };
  const NAMES = { en: 'English', ja: '日本語', de: 'Deutsch', fr: 'Français', es: 'Español', pt: 'Português', 'zh-TW': '繁體中文（台灣）', ko: '한국어', th: 'ไทย' };

  const pick = () => {
    const q = new URLSearchParams(location.search).get('lang');
    const traditional = (tag) => /^zh[-_](tw|hant|hk|mo)([-_]|$)/i.test(tag);
    if (q && Object.hasOwn(TEXT, q)) return q;
    if (traditional(q)) return 'zh-TW';
    let saved = null;
    try {
      saved = localStorage.getItem(LANG_KEY);
    } catch {
      /* the choice just cannot be saved */
    }
    if (saved && Object.hasOwn(TEXT, saved)) return saved;
    if (traditional(saved)) return 'zh-TW';
    for (const l of navigator.languages || [navigator.language || '']) {
      if (traditional(l)) return 'zh-TW';
      const base = String(l).toLowerCase().split(/[-_]/)[0];
      if (TEXT[base]) return base;
    }
    return 'en';
  };
  let lang = pick();
  const t = (k, ...a) => {
    const v = TEXT[lang][k] ?? TEXT.en[k];
    return typeof v === 'function' ? v(...a) : v;
  };

  function applyDom() {
    document.documentElement.lang = lang;
    // The texts are fixed strings written in this file (not user input), so they can contain simple tags such as <b>
    for (const el of document.querySelectorAll('[data-i18n]')) el.innerHTML = t(el.dataset.i18n);
    const shot = document.querySelector('.about .shot'); // the picture's description follows the language too
    if (shot) shot.alt = t('imgAlt');
    for (const a of document.querySelectorAll('a[data-legal]')) a.href = lang === 'ja' ? `./${a.dataset.legal}.html` : `./${a.dataset.legal}.en.html`;
    $('lang').value = lang;
  }
  for (const c of Object.keys(TEXT)) {
    const o = document.createElement('option');
    o.value = c;
    o.textContent = NAMES[c];
    $('lang').appendChild(o);
  }
  $('lang').addEventListener('change', () => {
    lang = $('lang').value;
    try {
      localStorage.setItem(LANG_KEY, lang);
    } catch {
      /* the choice just cannot be saved */
    }
    applyDom();
    if (!$('choose').hidden) void refresh();
  });

  const saved = () => {
    try {
      return JSON.parse(localStorage.getItem(SESSION) || 'null');
    } catch {
      return null;
    }
  };

  /** Offer the watch page when the main world's server has it (an older server does not) */
  async function offerWatch() {
    const s = await status('live');
    $('watchRow').hidden = !(s && s.watch);
  }

  /** Before login, the Twitch player is loaded only after a click: before that, nothing is sent to Twitch */
  /**
   * Add to the daily totals ('visit' once per browser tab, 'register' when the register screen opens). Nothing that identifies the person is sent;
   * the same session key as the game page, so a person who goes on to the game is not counted twice. A failure is ignored
   */
  /** Where this visit came from: a link's `?src=` tag, else the kind of site that linked here. Never a full address */
  function visitSource() {
    const tag = (new URLSearchParams(location.search).get('src') || '').toLowerCase();
    if (/^[a-z0-9_-]{1,16}$/.test(tag)) return tag;
    let host = '';
    try {
      host = new URL(document.referrer).hostname;
    } catch {
      // no referrer
    }
    if (!host || host === location.hostname) return 'direct';
    if (/(^|\.)(x|twitter)\.com$|^t\.co$/.test(host)) return 'x';
    if (/(^|\.)twitch\.tv$/.test(host)) return 'twitch';
    if (/(^|\.)(youtube\.com|youtu\.be)$/.test(host)) return 'youtube';
    if (/(^|\.)discord(app)?\.com$/.test(host)) return 'discord';
    if (/(^|\.)reddit\.com$/.test(host)) return 'reddit';
    if (/(^|\.)(google|bing|yahoo|duckduckgo)\./.test(host)) return 'search';
    return 'other';
  }

  function hit(kind) {
    if (kind === 'visit') {
      try {
        if (sessionStorage.getItem('rivalines-hit')) return;
        sessionStorage.setItem('rivalines-hit', '1');
      } catch {
        // storage blocked: count every open
      }
    }
    void fetch('/api/hit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(kind === 'visit' ? { kind, src: visitSource() } : { kind }), keepalive: true }).catch(() => {});
  }

  function setupLive() {
    const btn = $('liveBtn');
    btn.addEventListener('click', () => {
      const f = document.createElement('iframe');
      f.className = 'live-frame';
      f.src = `https://player.twitch.tv/?channel=rivalines_live&parent=${encodeURIComponent(location.hostname)}&muted=true&autoplay=true`;
      f.allow = 'autoplay; fullscreen';
      f.allowFullscreen = true;
      f.referrerPolicy = 'origin';
      f.title = 'Rivalines live stream';
      $('demoBox').replaceChildren(f);
      $('liveNote').hidden = true;
    });
    $('liveNote').hidden = false;
  }

  /** On the world-choosing screen (after login) the Twitch player is shown by itself, below the worlds; it loads only when scrolled near */
  function showStream(on) {
    const box = $('streamFrame');
    if (!on) return void box.replaceChildren();
    if (box.firstChild) return;
    const f = document.createElement('iframe');
    f.className = 'live-frame';
    f.src = `https://player.twitch.tv/?channel=rivalines_live&parent=${encodeURIComponent(location.hostname)}&muted=true&autoplay=true`;
    f.allow = 'autoplay; fullscreen';
    f.allowFullscreen = true;
    f.loading = 'lazy';
    f.referrerPolicy = 'origin';
    f.title = 'Rivalines live stream';
    box.appendChild(f);
  }

  function show() {
    void offerWatch();
    const s = saved();
    $('auth').hidden = !!s;
    if (!s) void captchaMount('cfAuth');
    $('choose').hidden = !s;
    showStream(!!s);
    if (s) {
      $('who').textContent = s.name;
      const last = localStorage.getItem(LAST);
      for (const e of ENVS) $('card-' + e).classList.toggle('last', e === last);
      refresh();
    }
  }

  async function status(env) {
    try {
      const r = await fetch(`/${env}/api/status`, { cache: 'no-store' });
      return r.ok ? await r.json() : null;
    } catch {
      return null;
    }
  }

  async function refresh() {
    for (const env of ENVS) {
      const el = $('stat-' + env);
      if (!el.textContent) el.textContent = t('checking');
      const s = await status(env);
      el.textContent = '';
      const badge = document.createElement('span');
      if (!s) {
        badge.className = 'ng';
        badge.textContent = t('down');
        el.appendChild(badge);
        continue;
      }
      badge.className = 'ok';
      badge.textContent = t('up');
      el.appendChild(badge);
      const info = [];
      if (typeof s.online === 'number') info.push(t('online', s.online, s.maxOnline));
      if (s.date) info.push(t('gameDate', s.date));
      if (s.env && s.env.version && s.env.version !== 'dev') info.push(t('version', s.env.version));
      if (info.length) el.appendChild(document.createTextNode(' ・ ' + info.join(' ・ ')));
    }
  }

  // The human check (Cloudflare Turnstile). It is on only when the server has the keys (its /api/status tells the public site key)
  const CAPTCHA = { siteKey: '', loading: null, widgets: {}, tokens: {} };
  function captchaLoad() {
    CAPTCHA.loading ??= (async () => {
      try {
        const r = await fetch('/api/status', { cache: 'no-store' });
        const s = r.ok ? await r.json() : null;
        if (!s || !s.captcha || !s.captcha.siteKey) return false;
        CAPTCHA.siteKey = s.captcha.siteKey;
        await new Promise((ok, ng) => {
          const el = document.createElement('script');
          el.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
          el.onload = ok;
          el.onerror = ng;
          document.head.appendChild(el);
        });
        return true;
      } catch {
        return false; // when the check cannot load, the server's answer decides (it asks for the token)
      }
    })();
    return CAPTCHA.loading;
  }
  /** Show the check in the container `id` (once; while its window is visible) */
  async function captchaMount(id) {
    if (!(await captchaLoad()) || CAPTCHA.widgets[id] !== undefined || !window.turnstile) return;
    CAPTCHA.widgets[id] = window.turnstile.render('#' + id, {
      sitekey: CAPTCHA.siteKey,
      theme: 'dark',
      language: lang,
      callback: (tok) => (CAPTCHA.tokens[id] = tok),
      'expired-callback': () => (CAPTCHA.tokens[id] = ''),
      'error-callback': () => (CAPTCHA.tokens[id] = ''),
    });
  }
  const captchaId = (kind) => (kind === 'register' ? 'cfReg' : 'cfAuth');

  /** Log in or register. Returns true on success. `errEl` is where a failure is shown (the login form, or the sign-up window) */
  async function auth(kind, name, password, errEl, email) {
    errEl.textContent = '';
    for (const b of document.querySelectorAll('#authForm button, #regForm button')) b.disabled = true;
    try {
      // lang: the server returns the reason for a failure in this language
      const body = { name, password, lang };
      if (email) body.email = email;
      const cid = captchaId(kind);
      if (CAPTCHA.siteKey) {
        if (!CAPTCHA.tokens[cid]) {
          errEl.textContent = t('captchaWait');
          return false;
        }
        body.captcha = CAPTCHA.tokens[cid];
      }
      const r = await fetch(`/api/${kind}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      let j = await r.json().catch(() => ({ ok: false, reason: t('badResponse') }));
      if (!j.ok) {
        errEl.textContent = j.reason || t('failed');
        return false;
      }
      // Sign-up with mail: the account is made when the mailed code comes back
      if (j.pending) {
        j = await askMailCode(email, j.pending);
        if (!j) return false; // closed: back to the form
      }
      localStorage.setItem(SESSION, JSON.stringify({ token: j.token, nextToken: j.nextToken, name: j.name }));
      $('upw').value = '';
      // The recovery code is shown once: wait until the player has saved it
      if (kind === 'register' && j.recoveryCode) await showCode(j.recoveryCode);
      show();
      return true;
    } catch {
      errEl.textContent = t('noConnect');
      return false;
    } finally {
      // A token works only once: after every attempt, ask for a new check
      const rid = captchaId(kind);
      if (CAPTCHA.widgets[rid] !== undefined && window.turnstile) {
        CAPTCHA.tokens[rid] = '';
        window.turnstile.reset(CAPTCHA.widgets[rid]);
      }
      for (const b of document.querySelectorAll('#authForm button, #regForm button')) b.disabled = false;
      $('regGo').disabled = !$('regAgree').checked;
    }
  }

  /** Ask for the 6-digit code that was mailed. Resolves with the login, or null when the window is closed */
  function askMailCode(address, pending) {
    return new Promise((resolve) => {
      const err = $('mcErr');
      const done = (v) => {
        $('mcModal').hidden = true;
        $('mcCode').value = '';
        err.textContent = '';
        resolve(v);
      };
      $('mcLead').textContent = t('mcLead').replace('{address}', address);
      $('mcModal').hidden = false;
      $('mcCode').focus();
      $('mcCancel').onclick = () => done(null);
      $('mcForm').onsubmit = async (e) => {
        e.preventDefault();
        $('mcGo').disabled = true;
        try {
          const r = await fetch('/api/register/confirm', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ pending, code: $('mcCode').value, lang }),
          });
          const j = await r.json().catch(() => ({ ok: false, reason: t('badResponse') }));
          if (j.ok) done(j);
          else err.textContent = j.reason || t('failed');
        } catch {
          err.textContent = t('noConnect');
        } finally {
          $('mcGo').disabled = false;
        }
      };
    });
  }

  /** Show the one-time recovery code and wait until the player says it is saved */
  function showCode(code) {
    return new Promise((resolve) => {
      $('rcCode').value = code;
      $('rcSaved').checked = false;
      $('rcGo').disabled = true;
      $('rcModal').hidden = false;
      $('rcCode').focus();
      $('rcCode').select();
      $('rcCopy').onclick = () => void navigator.clipboard?.writeText(code).catch(() => {});
      $('rcSaved').onchange = () => ($('rcGo').disabled = !$('rcSaved').checked);
      $('rcForm').onsubmit = (e) => {
        e.preventDefault();
        if (!$('rcSaved').checked) return;
        $('rcModal').hidden = true;
        $('rcCode').value = '';
        resolve();
      };
    });
  }

  // The sign-up window: its own fields, notes, and agreement (separate from the login form)
  // Same rule as validRegistrationName in src/shared/accountName.ts.
  const NAME_OK = /^[A-Za-z0-9_]{2,16}$/;
  const closeReg = () => {
    $('regModal').hidden = true;
    for (const id of ['regPwIn', 'regPw2In']) $(id).value = '';
    $('regErr').textContent = '';
  };
  /** Whether the server signs people up by e-mail. Without it the address field stays hidden and a recovery code is given instead */
  let mailOn = false;
  async function useMail() {
    const s = await status('live');
    mailOn = !!(s && s.mail);
    $('regMailRow').hidden = $('regNoteMail').hidden = !mailOn;
    $('regNoteCode').hidden = mailOn;
  }
  $('register').addEventListener('click', () => {
    hit('register');
    $('err').textContent = '';
    // The login field also takes an address: do not carry that over as a name
    $('regNameIn').value = $('uname').value.includes('@') ? '' : $('uname').value;
    void useMail();
    $('regAgree').checked = false;
    $('regGo').disabled = true;
    $('regModal').hidden = false;
    void captchaMount('cfReg');
    ($('regNameIn').value ? $('regPwIn') : $('regNameIn')).focus();
  });
  $('regCancel').addEventListener('click', closeReg);
  $('regAgree').addEventListener('change', () => ($('regGo').disabled = !$('regAgree').checked));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('regModal').hidden && $('mcModal').hidden) closeReg();
  });
  $('regForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('regNameIn').value;
    const pw = $('regPwIn').value;
    const err = $('regErr');
    if (!NAME_OK.test(name)) return void (err.textContent = t('badName'));
    if (pw.length < 6) return void (err.textContent = t('shortPw'));
    if (pw !== $('regPw2In').value) return void (err.textContent = t('pwMismatch'));
    const email = mailOn ? $('regMailIn').value.trim() : '';
    if (mailOn && !email) return void (err.textContent = t('mailNeeded'));
    if (await auth('register', name, pw, err, email)) closeReg();
  });

  $('authForm').addEventListener('submit', (e) => {
    e.preventDefault();
    void auth('login', $('uname').value, $('upw').value, $('err'));
  });
  $('logout').addEventListener('click', () => {
    localStorage.removeItem(SESSION);
    show();
  });
  for (const b of document.querySelectorAll('[data-env]')) {
    b.addEventListener('click', () => {
      localStorage.setItem(LAST, b.dataset.env);
      location.href = `/${b.dataset.env}/`;
    });
  }
  setInterval(() => !$('choose').hidden && refresh(), 15000);
  // The link in a recovery mail opens this page: the game page has the form for the new password
  const reset = new URLSearchParams(location.search).get('reset');
  if (reset) return void location.replace(`/live/?reset=${encodeURIComponent(reset)}`);
  applyDom();
  hit('visit');
  void useMail();
  setupLive();
  show();
})();
