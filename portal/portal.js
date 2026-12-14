// Rivalines portal: log in, then choose whether to play production or the next version.
// The login information (token) is saved under the same localStorage key as the game screen (so after choosing, you can enter as is).
// The language follows the same rule as the game: the saved choice (localStorage `rivalines-lang` or ?lang=) → the browser's languages → English.
(() => {
  const SESSION = 'simulator-multi-session';
  const LAST = 'rivalines-last-env';
  const LANG_KEY = 'rivalines-lang';
  const ENVS = ['live', 'next'];
  const $ = (id) => document.getElementById(id);

  const TEXT = {
    en: {
      imgAlt: 'Rivalines: a pixel-art town with roads and houses',
      tag: 'Build transit. Grow cities. Outplay your rivals.',
      lang: 'Language',
      name: 'Name',
      password: 'Password',
      login: 'Log in',
      register: 'Sign up',
      terms: 'Terms of Service',
      privacy: 'Privacy Policy',
      manual: 'Manual',
      whatsnew: "What's New",
      hello: ', which world do you want to play?',
      liveTitle: 'Main World',
      liveDesc: 'The world everyone plays in. Your company and records are kept.',
      liveGo: 'Play in the Main World',
      nextTitle: 'Test World',
      beta: 'Test',
      nextDesc1: 'A world to try new features early. ',
      nextDesc2: 'Data may be erased without notice',
      nextDesc3: ' (the Main World is not affected).',
      nextGo: 'Try the Test World',
      shared: 'Your account is shared, and your company data is separate for each world. You can choose again anytime from "Choose world" in the game.',
      regTitle: 'Sign up',
      regLead: 'You only need a name and a password. No email address or real name is needed.',
      regName: 'Name (2-16 characters: letters, digits, _ or -)',
      regPw: 'Password (at least 6 characters)',
      regPw2: 'Password (again)',
      regNote1: 'Your name is visible to other players. Please do not use your real name.',
      regNote2: 'When you finish signing up, a recovery code is shown. Save it: you need it if you forget your name or password.',
      forgot: 'Forgot your name or password?',
      rcTitle: 'Recovery code',
      rcLead: 'If you forget your name or password, this code lets you choose a new password. It cannot be shown again once you close this window. Write it down or save it in a password manager.',
      rcCopy: 'Copy',
      rcSaved: 'I have saved the recovery code',
      rcClose: 'Continue',
      regNote3: 'One account per person.',
      regAgree: 'I agree to the',
      cancel: 'Cancel',
      regGo: 'Create account',
      badName: 'The name must be 2-16 characters (letters, digits, _ or -).',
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
      aboutP1:
        'Rivalines is a free multiplayer transit and city-building game that runs in your browser. Lay roads and railways, open bus, train and air routes, and watch towns grow around your stations — while other players do the same in the same world.',
      feat1: '<b>Build a network:</b> roads, tracks, signals, stations, depots and airports, with timetables and routes you design.',
      feat2: '<b>Grow towns:</b> good service brings passengers, new buildings and bigger cities.',
      feat3: '<b>Run a company:</b> earn fares, build hotels, malls and stadiums, take loans, buy rivals and watch your share price.',
      feat4: '<b>Compete live:</b> one shared world with rankings, auctions, partnerships and chat.',
      feat5: '<b>No install, no email:</b> play on a PC or phone — sign up with just a name and password.',
      aboutP2: 'Available in English, Japanese, German, French, Spanish and Portuguese. All names in the game are fictional.',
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
      name: 'Name',
      password: 'Passwort',
      login: 'Anmelden',
      register: 'Registrieren',
      terms: 'Nutzungsbedingungen',
      privacy: 'Datenschutzerklärung',
      manual: 'Handbuch',
      whatsnew: 'Neuigkeiten',
      hello: ', welche Welt möchtest du spielen?',
      liveTitle: 'Main World',
      liveDesc: 'Die Welt, in der alle spielen. Deine Firma und deine Rekorde bleiben erhalten.',
      liveGo: 'In der Hauptwelt spielen',
      nextTitle: 'Testwelt',
      beta: 'Test',
      nextDesc1: 'Eine Welt, um neue Funktionen früh auszuprobieren. ',
      nextDesc2: 'Daten können ohne Vorankündigung gelöscht werden',
      nextDesc3: ' (die Hauptwelt ist davon nicht betroffen).',
      nextGo: 'Testwelt ausprobieren',
      shared: 'Dein Konto gilt für beide Welten, die Firmendaten sind je Welt getrennt. Im Spiel kannst du jederzeit über „Welt wechseln“ neu wählen.',
      regTitle: 'Registrieren',
      regLead: 'Du brauchst nur einen Namen und ein Passwort. E-Mail-Adresse und echter Name sind nicht nötig.',
      regName: 'Name (2–16 Zeichen: Buchstaben, Ziffern, _ oder -)',
      regPw: 'Passwort (mindestens 6 Zeichen)',
      regPw2: 'Passwort (wiederholen)',
      regNote1: 'Dein Name ist für andere Spieler sichtbar. Bitte verwende nicht deinen echten Namen.',
      regNote2: 'Nach der Anmeldung wird ein Wiederherstellungscode angezeigt. Speichere ihn: Du brauchst ihn, wenn du Namen oder Passwort vergisst.',
      forgot: 'Name oder Passwort vergessen?',
      rcTitle: 'Wiederherstellungscode',
      rcLead: 'Wenn du deinen Namen oder dein Passwort vergisst, kannst du mit diesem Code ein neues Passwort festlegen. Nach dem Schließen wird er nicht mehr angezeigt. Schreibe ihn auf oder speichere ihn in einem Passwortmanager.',
      rcCopy: 'Kopieren',
      rcSaved: 'Ich habe den Wiederherstellungscode gespeichert',
      rcClose: 'Weiter',
      regNote3: 'Ein Konto pro Person.',
      regAgree: 'Ich stimme zu:',
      cancel: 'Abbrechen',
      regGo: 'Konto erstellen',
      badName: 'Der Name muss 2–16 Zeichen lang sein (Buchstaben, Ziffern, _ oder -).',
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
      aboutP1:
        'Rivalines ist ein kostenloses Multiplayer-Spiel im Browser rund um Verkehr und Stadtbau. Verlege Straßen und Schienen, eröffne Bus-, Bahn- und Fluglinien und sieh zu, wie Städte um deine Bahnhöfe wachsen – während andere Spieler in derselben Welt dasselbe tun.',
      feat1: '<b>Netz bauen:</b> Straßen, Gleise, Signale, Bahnhöfe, Depots und Flughäfen, mit Fahrplänen und Linien nach deinem Entwurf.',
      feat2: '<b>Städte wachsen lassen:</b> Gute Verbindungen bringen Fahrgäste, neue Gebäude und größere Städte.',
      feat3: '<b>Eine Firma führen:</b> Fahrgeld verdienen, Hotels, Einkaufszentren und Stadien bauen, Kredite aufnehmen, Rivalen kaufen und den Aktienkurs im Blick behalten.',
      feat4: '<b>Live konkurrieren:</b> eine gemeinsame Welt mit Ranglisten, Auktionen, Partnerschaften und Chat.',
      feat5: '<b>Keine Installation, keine E-Mail:</b> auf PC oder Handy spielen – Registrierung nur mit Name und Passwort.',
      aboutP2: 'Verfügbar auf Englisch, Japanisch, Deutsch, Französisch, Spanisch und Portugiesisch. Alle Namen im Spiel sind frei erfunden.',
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
      name: 'Nom',
      password: 'Mot de passe',
      login: 'Se connecter',
      register: "S'inscrire",
      terms: "Conditions d'utilisation",
      privacy: 'Politique de confidentialité',
      manual: 'Manuel',
      whatsnew: 'Nouveautés',
      hello: ', à quel monde voulez-vous jouer ?',
      liveTitle: 'Monde principal',
      liveDesc: 'Le monde où tout le monde joue. Votre entreprise et vos records sont conservés.',
      liveGo: 'Jouer dans le monde principal',
      nextTitle: 'Monde de test',
      beta: 'Test',
      nextDesc1: 'Un monde pour essayer les nouveautés en avance. ',
      nextDesc2: 'Les données peuvent être effacées sans préavis',
      nextDesc3: " (le monde principal n'est pas touché).",
      nextGo: 'Essayer le monde de test',
      shared:
        'Votre compte est commun, et les données de votre entreprise sont séparées pour chaque monde. Vous pouvez rechoisir à tout moment avec « Changer de monde » dans le jeu.',
      regTitle: "S'inscrire",
      regLead: "Un nom et un mot de passe suffisent. Aucune adresse e-mail ni vrai nom n'est nécessaire.",
      regName: 'Nom (2 à 16 caractères : lettres, chiffres, _ ou -)',
      regPw: 'Mot de passe (6 caractères minimum)',
      regPw2: 'Mot de passe (confirmation)',
      regNote1: "Votre nom est visible des autres joueurs. N'utilisez pas votre vrai nom.",
      regNote2: 'À la fin de l\'inscription, un code de récupération s\'affiche. Conservez-le : il sert si vous oubliez votre nom ou votre mot de passe.',
      forgot: 'Nom ou mot de passe oublié ?',
      rcTitle: 'Code de récupération',
      rcLead: 'Si vous oubliez votre nom ou votre mot de passe, ce code vous permet d\'en choisir un nouveau. Il ne sera plus affiché une fois cette fenêtre fermée. Notez-le ou enregistrez-le dans un gestionnaire de mots de passe.',
      rcCopy: 'Copier',
      rcSaved: 'J\'ai enregistré le code de récupération',
      rcClose: 'Continuer',
      regNote3: 'Un compte par personne.',
      regAgree: "J'accepte les",
      cancel: 'Annuler',
      regGo: 'Créer le compte',
      badName: 'Le nom doit comporter 2 à 16 caractères (lettres, chiffres, _ ou -).',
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
      aboutP1:
        "Rivalines est un jeu multijoueur gratuit de transports et de construction de villes, qui se joue dans le navigateur. Posez routes et voies ferrées, ouvrez des lignes de bus, de train et d'avion, et regardez les villes grandir autour de vos gares — pendant que d'autres joueurs font de même dans le même monde.",
      feat1: '<b>Bâtir un réseau :</b> routes, voies, signaux, gares, dépôts et aéroports, avec les horaires et les lignes que vous concevez.',
      feat2: '<b>Faire grandir les villes :</b> un bon service amène des voyageurs, de nouveaux bâtiments et de plus grandes villes.',
      feat3: '<b>Diriger une entreprise :</b> encaissez les recettes, construisez hôtels, centres commerciaux et stades, empruntez, rachetez vos rivaux et surveillez votre cours.',
      feat4: '<b>Se mesurer en direct :</b> un monde partagé avec classements, enchères, partenariats et chat.',
      feat5: '<b>Sans installation, sans e-mail :</b> jouez sur PC ou mobile — inscription avec un simple nom et un mot de passe.',
      aboutP2: 'Disponible en anglais, japonais, allemand, français, espagnol et portugais. Tous les noms du jeu sont fictifs.',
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
      name: 'Nombre',
      password: 'Contraseña',
      login: 'Iniciar sesión',
      register: 'Registrarse',
      terms: 'Condiciones de uso',
      privacy: 'Política de privacidad',
      manual: 'Manual',
      whatsnew: 'Novedades',
      hello: ', ¿en qué mundo quieres jugar?',
      liveTitle: 'Mundo principal',
      liveDesc: 'El mundo en el que juega todo el mundo. Tu empresa y tu historial se conservan.',
      liveGo: 'Jugar en el Mundo principal',
      nextTitle: 'Mundo de prueba',
      beta: 'Prueba',
      nextDesc1: 'Un mundo para probar las novedades antes que nadie. ',
      nextDesc2: 'Los datos pueden borrarse sin previo aviso',
      nextDesc3: ' (esto no afecta al Mundo principal).',
      nextGo: 'Probar el Mundo de prueba',
      shared:
        'Tu cuenta es la misma en ambos mundos, pero los datos de tu empresa son independientes en cada uno. Puedes volver a elegir en cualquier momento desde "Elegir mundo" dentro del juego.',
      regTitle: 'Registrarse',
      regLead: 'Solo necesitas un nombre y una contraseña. No se requiere correo electrónico ni nombre real.',
      regName: 'Nombre (2-16 caracteres: letras, números, _ o -)',
      regPw: 'Contraseña (mínimo 6 caracteres)',
      regPw2: 'Contraseña (repetir)',
      regNote1: 'Tu nombre es visible para otros jugadores. No uses tu nombre real.',
      regNote2: 'Al terminar el registro se muestra un código de recuperación. Guárdalo: lo necesitarás si olvidas tu nombre o contraseña.',
      forgot: '¿Olvidaste tu nombre o contraseña?',
      rcTitle: 'Código de recuperación',
      rcLead: 'Si olvidas tu nombre o tu contraseña, este código te permite elegir una nueva. No se vuelve a mostrar al cerrar esta ventana. Anótalo o guárdalo en un gestor de contraseñas.',
      rcCopy: 'Copiar',
      rcSaved: 'He guardado el código de recuperación',
      rcClose: 'Continuar',
      regNote3: 'Una cuenta por persona.',
      regAgree: 'Acepto los',
      cancel: 'Cancelar',
      regGo: 'Crear cuenta',
      badName: 'El nombre debe tener entre 2 y 16 caracteres (letras, números, _ o -).',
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
      aboutP1:
        'Rivalines es un juego multijugador gratuito de transporte y construcción de ciudades que se juega en el navegador. Traza carreteras y vías, abre líneas de autobús, tren y avión, y observa cómo crecen las ciudades alrededor de tus estaciones, mientras otros jugadores hacen lo mismo en el mismo mundo.',
      feat1: '<b>Construye una red:</b> carreteras, vías, señales, estaciones, depósitos y aeropuertos, con horarios y líneas diseñados por ti.',
      feat2: '<b>Haz crecer las ciudades:</b> un buen servicio atrae pasajeros, nuevos edificios y ciudades más grandes.',
      feat3: '<b>Dirige una empresa:</b> cobra tarifas, construye hoteles, centros comerciales y estadios, solicita préstamos, compra a tus rivales y vigila tu cotización.',
      feat4: '<b>Compite en directo:</b> un mundo compartido con clasificaciones, subastas, alianzas y chat.',
      feat5: '<b>Sin instalación, sin correo:</b> juega en PC o móvil, con solo un nombre y una contraseña.',
      aboutP2: 'Disponible en inglés, japonés, alemán, francés, español y portugués. Todos los nombres del juego son ficticios.',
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
      name: 'Nome',
      password: 'Senha',
      login: 'Entrar',
      register: 'Cadastrar-se',
      terms: 'Termos de Uso',
      privacy: 'Política de Privacidade',
      manual: 'Manual',
      whatsnew: 'Novidades',
      hello: ', em qual mundo você quer jogar?',
      liveTitle: 'Mundo Principal',
      liveDesc: 'O mundo onde todos jogam. Sua empresa e seu histórico são mantidos.',
      liveGo: 'Jogar no Mundo Principal',
      nextTitle: 'Mundo de Teste',
      beta: 'Teste',
      nextDesc1: 'Um mundo para testar novidades antes de todo mundo. ',
      nextDesc2: 'Os dados podem ser apagados sem aviso prévio',
      nextDesc3: ' (o Mundo Principal não é afetado).',
      nextGo: 'Testar o Mundo de Teste',
      shared:
        'Sua conta é a mesma nos dois mundos, mas os dados da sua empresa são separados em cada um. Você pode escolher de novo a qualquer momento em "Escolher mundo", dentro do jogo.',
      regTitle: 'Cadastrar-se',
      regLead: 'Basta um nome e uma senha. Não é necessário e-mail nem nome verdadeiro.',
      regName: 'Nome (2 a 16 caracteres: letras, números, _ ou -)',
      regPw: 'Senha (mínimo de 6 caracteres)',
      regPw2: 'Senha (confirmar)',
      regNote1: 'Seu nome é visível para outros jogadores. Não use seu nome verdadeiro.',
      regNote2: 'Ao concluir o cadastro, um código de recuperação é mostrado. Guarde-o: você precisará dele se esquecer o nome ou a senha.',
      forgot: 'Esqueceu o nome ou a senha?',
      rcTitle: 'Código de recuperação',
      rcLead: 'Se você esquecer seu nome ou sua senha, este código permite definir uma nova senha. Ele não será mostrado de novo depois que você fechar esta janela. Anote-o ou salve-o em um gerenciador de senhas.',
      rcCopy: 'Copiar',
      rcSaved: 'Salvei o código de recuperação',
      rcClose: 'Continuar',
      regNote3: 'Uma conta por pessoa.',
      regAgree: 'Eu aceito os',
      cancel: 'Cancelar',
      regGo: 'Criar conta',
      badName: 'O nome deve ter de 2 a 16 caracteres (letras, números, _ ou -).',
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
      aboutP1:
        'Rivalines é um jogo multijogador gratuito de transporte e construção de cidades, jogado no navegador. Trace ruas e trilhos, abra linhas de ônibus, trem e avião, e veja as cidades crescerem ao redor das suas estações, enquanto outros jogadores fazem o mesmo no mesmo mundo.',
      feat1: '<b>Construa uma rede:</b> ruas, trilhos, sinais, estações, garagens e aeroportos, com horários e linhas que você mesmo projeta.',
      feat2: '<b>Faça as cidades crescerem:</b> um bom serviço traz passageiros, novos prédios e cidades maiores.',
      feat3: '<b>Administre uma empresa:</b> receba tarifas, construa hotéis, shoppings e estádios, faça empréstimos, compre rivais e acompanhe o valor das suas ações.',
      feat4: '<b>Compita em tempo real:</b> um mundo compartilhado com rankings, leilões, parcerias e chat.',
      feat5: '<b>Sem instalação, sem e-mail:</b> jogue no PC ou no celular, cadastrando-se apenas com nome e senha.',
      aboutP2: 'Disponível em inglês, japonês, alemão, francês, espanhol e português. Todos os nomes do jogo são fictícios.',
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
      name: '名前',
      password: 'パスワード',
      login: 'ログイン',
      register: '新規登録',
      terms: '利用規約',
      privacy: 'プライバシーポリシー',
      manual: 'マニュアル',
      whatsnew: '更新情報',
      hello: ' さん、プレイするワールドを選択してください。',
      liveTitle: 'メインワールド',
      liveDesc: 'すべてのプレイヤーが参加する、Rivalinesのメインとなるワールドです。<br>ここで築いた会社や街、ゲームの進行状況は継続して保存されます。',
      liveGo: 'メインワールドでプレイ',
      nextTitle: 'テストワールド',
      beta: 'テスト',
      nextDesc1: '開発中の新機能をいち早く体験できるテスト用のワールドです。<br>',
      nextDesc2: 'ゲームの仕様変更や動作確認のため、データが予告なくリセットされる場合があります。',
      nextDesc3: '<br>なお、テストワールドのデータがリセットされても、メインワールドには影響しません。',
      nextGo: 'テストワールドでプレイ',
      shared:
        'アカウントは両ワールドで共通ですが、会社のデータやゲームの進行状況はワールドごとに独立しています。<br>ワールドはゲーム内の「ワールド選択」から、いつでも切り替えられます。',
      regTitle: '新規登録',
      regLead: '名前とパスワードだけで登録できます。メールアドレスや本名は要りません。',
      regName: '名前(2〜16文字。文字・数字・_ -)',
      regPw: 'パスワード(6文字以上)',
      regPw2: 'パスワード(もう一度)',
      regNote1: '名前は、ほかのプレイヤーにも見えます。本名は使わないでください。',
      regNote2: '登録が終わると、復旧コードが1つ出ます。名前やパスワードを忘れたときに使うので、保存してください。',
      forgot: '名前・パスワードを忘れたとき',
      rcTitle: '復旧コード',
      rcLead: '名前やパスワードを忘れたときに、このコードで新しいパスワードを決められます。画面を閉じると、もう一度は見られません。書き留めるか、パスワード管理アプリに保存してください。',
      rcCopy: 'コピー',
      rcSaved: '復旧コードを保存しました',
      rcClose: '続ける',
      regNote3: 'アカウントは、1人につき1つです。',
      regAgree: '次に同意します:',
      cancel: 'キャンセル',
      regGo: '登録する',
      badName: '名前は2〜16文字(文字・数字・_-)です',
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
      aboutP1:
        'Rivalines は、ブラウザ上で手軽に遊べる、無料のマルチプレイ対応・交通経営シミュレーションゲームです。<br><br>道路や線路を敷設し、バス・鉄道・航空路線を運営しながら、自分だけの交通網を築き上げましょう。<br><br>あなたの路線が街を発展させ、駅や停留所の周辺には新たな建物や人々が集まっていきます。<br>同じワールドでは、ほかのプレイヤーもそれぞれの会社を経営し、独自の交通網を発展させています。',
      feat1: '<b>交通網を築く</b><br>道路・線路・信号・駅・車両基地・空港などを自由に配置。路線や時刻表も自分で設計し、交通網をつくり上げましょう。',
      feat2: '<b>街を発展させる</b><br>交通の利便性が高まると、乗客が増え、街も少しずつ発展していきます。新たな建物が建ち並び、やがて大きな都市へと成長していきます。',
      feat3:
        '<b>会社を経営する</b><br>運賃収入をもとに事業を拡大。ホテルや商業施設、スタジアムなどを建設したり、融資を活用したり、ライバル会社を買収したりと、さまざまな経営戦略を楽しめます。会社の価値や株価にも目を配りましょう。',
      feat4:
        '<b>世界中のプレイヤーと競う</b><br>すべてのプレイヤーが同じワールドを共有するリアルタイムのマルチプレイ。ランキングや競売、企業間の提携、チャットを通じて、ほかのプレイヤーとの交流や競争を楽しめます。',
      feat5:
        '<b>すぐに始められる</b><br>インストールは不要。パソコンでもスマートフォンでも、ブラウザからそのままプレイできます。メールアドレスも必要ありません。名前とパスワードだけで登録できます。',
      aboutP2: '日本語・英語・ドイツ語・フランス語・スペイン語・ポルトガル語に対応しています。なお、ゲーム内に登場する名称や企業などは、すべて架空のものです。',
      checking: '確認中…',
      down: '● 停止中(しばらくしてからお試しください)',
      up: '● 稼働中',
      online: (n, max) => `オンライン ${n}${max ? '/' + max : ''}人`,
      gameDate: (d) => `ゲーム内日付 ${d}`,
      version: (v) => `バージョン ${v}`,
      badResponse: 'サーバーの応答が正しくありません',
      failed: '失敗しました',
      noConnect: 'サーバーに接続できません',
      captchaWait: '先に「人かどうかの確認」を完了してください',
    },
  };
  const NAMES = { en: 'English', ja: '日本語', de: 'Deutsch', fr: 'Français', es: 'Español', pt: 'Português' };

  const pick = () => {
    const q = new URLSearchParams(location.search).get('lang');
    if (q && TEXT[q]) return q;
    let saved = null;
    try {
      saved = localStorage.getItem(LANG_KEY);
    } catch {
      /* the choice just cannot be saved */
    }
    if (saved && TEXT[saved]) return saved;
    for (const l of navigator.languages || [navigator.language || '']) {
      const base = String(l).toLowerCase().split('-')[0];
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
  async function auth(kind, name, password, errEl) {
    errEl.textContent = '';
    for (const b of document.querySelectorAll('#authForm button, #regForm button')) b.disabled = true;
    try {
      // lang: the server returns the reason for a failure in this language
      const body = { name, password, lang };
      const cid = captchaId(kind);
      if (CAPTCHA.siteKey) {
        if (!CAPTCHA.tokens[cid]) {
          errEl.textContent = t('captchaWait');
          return false;
        }
        body.captcha = CAPTCHA.tokens[cid];
      }
      const r = await fetch(`/api/${kind}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({ ok: false, reason: t('badResponse') }));
      if (!j.ok) {
        errEl.textContent = j.reason || t('failed');
        return false;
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
  const NAME_OK = /^[\p{L}\p{N}_-]{2,16}$/u;
  const closeReg = () => {
    $('regModal').hidden = true;
    for (const id of ['regPwIn', 'regPw2In']) $(id).value = '';
    $('regErr').textContent = '';
  };
  $('register').addEventListener('click', () => {
    hit('register');
    $('err').textContent = '';
    $('regNameIn').value = $('uname').value;
    $('regAgree').checked = false;
    $('regGo').disabled = true;
    $('regModal').hidden = false;
    void captchaMount('cfReg');
    ($('regNameIn').value ? $('regPwIn') : $('regNameIn')).focus();
  });
  $('regCancel').addEventListener('click', closeReg);
  $('regAgree').addEventListener('change', () => ($('regGo').disabled = !$('regAgree').checked));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('regModal').hidden) closeReg();
  });
  $('regForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('regNameIn').value.trim();
    const pw = $('regPwIn').value;
    const err = $('regErr');
    if (!NAME_OK.test(name)) return void (err.textContent = t('badName'));
    if (pw.length < 6) return void (err.textContent = t('shortPw'));
    if (pw !== $('regPw2In').value) return void (err.textContent = t('pwMismatch'));
    if (await auth('register', name, pw, err)) closeReg();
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
  applyDom();
  hit('visit');
  setupLive();
  show();
})();
