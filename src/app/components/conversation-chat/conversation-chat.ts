import {
  ChangeDetectorRef,
  Component,
  HostListener,
  ElementRef,
  Input,
  OnChanges,
  OnDestroy,
  SimpleChanges
} from '@angular/core';

import {
  CommonModule
} from '@angular/common';

import {
  FormsModule
} from '@angular/forms';

import {
  Subscription
} from 'rxjs';

import {
  ConversationService
} from '../../services/conversation-service';

import {
  ServicesWebsocket
} from '../../services/services-websocket';

import {
  ServicesWhatsapp
} from '../../services/services-whatsapp';

import {
  ConversationSummaryResponse
} from '../../interfaces/ConversationSummaryResponse';
import { TokensServices } from '../../services/tokens-services';
import { NotificationServices } from '../../services/notification-services';


@Component({
  selector: 'conversation-chat',

  standalone: true,

  imports: [
    CommonModule,
    FormsModule
  ],

  templateUrl: './conversation-chat.html',

  styleUrl: './conversation-chat.css'
})
export class ConversationChat implements OnChanges, OnDestroy {

  // =========================================================
  // CONVERSACIÓN
  // =========================================================

  @Input({ required: true }) conversation!: ConversationSummaryResponse | any;

  // =========================================================
  // MENSAJE
  // =========================================================

  public messageText = '';

  // =========================================================
  // ESTADOS
  // =========================================================

  public sending = false;

  public loading = false;

  public takingConversation = false;

  public errorMessage: string | null = null;

  selectedFile: File | null = null;

  returningToBot = false;

  actionsMenuOpen = false;

  // =========================================================
  // WEBSOCKET
  // =========================================================

  public websocketConnected = false;

  private conversationSubscription: Subscription | null = null;

  private subscribedConversationId: string | null = null;

  private presenceConversationId: string | null = null;

  // =========================================================
  // CONTROL DE CARGA
  // =========================================================

  private loadRequestVersion = 0;

  // =========================================================
  // MULTIMEDIA
  // =========================================================

  /**
   * Guarda:
   *
   * whatsappMessageId -> blob URL
   *
   * Ejemplo:
   *
   * wamid.xxx -> blob:http://localhost...
   */
  private readonly mediaUrls = new Map<string, string>();

  /**
   * Mensajes cuyo multimedia se está descargando.
   */
  private readonly loadingMedia = new Set<string>();


  /**
   * Mensajes cuyo multimedia no pudo cargarse.
   */
  private readonly mediaErrors = new Set<string>();


  // =========================================================
  // GRABACIÓN DE AUDIO
  // =========================================================

  public isRecording = false;
  public recordedAudio: Blob | null = null;
  public audioPreviewUrl: string | null = null;
  public recordingSeconds = 0;
  public audioError: string | null = null;

  private mediaRecorder: MediaRecorder | null = null;
  private audioStream: MediaStream | null = null;
  private audioChunks: BlobPart[] = [];
  private recordingInterval: ReturnType<typeof setInterval> | null = null;

  constructor(private conversationService: ConversationService,
    private servicesWebsocket: ServicesWebsocket,
    private servicesWhatsapp: ServicesWhatsapp,
    private elementRef: ElementRef,
    private cd: ChangeDetectorRef,
    private tokenServices: TokensServices,
    private notificationService: NotificationServices) { }

  // =========================================================
  // CAMBIO DE CONVERSACIÓN
  // =========================================================

  ngOnChanges(changes: SimpleChanges): void {

    if (!changes['conversation']) {

      return;

    }

    const conversationId = this.getConversationId(this.conversation);

    if (!conversationId) {

      return;

    }

    // Invalida peticiones anteriores.
    this.loadRequestVersion++;

    // Cancela WS anterior.
    this.unsubscribeFromConversation();

    // Libera multimedia anterior.
    this.clearMedia();

    this.messageText = '';

    this.errorMessage = null;

    this.sending = false;

    this.takingConversation = false;

    this.loadConversation(conversationId,this.loadRequestVersion);

    this.unsubscribeFromConversation();

  }

  // =========================================================
  // NOMBRE DEL USUARIO QUE HACE LOGIN
  // =========================================================
  public getName(): string | null {
    return this.tokenServices.getName();
  }

  // =========================================================
  // ROL DEL USUARIO
  // =========================================================
  public hasRole(role: string): boolean {
    return this.tokenServices.hasRole(role);
  }


  onPaste(event: ClipboardEvent): void {

    const clipboardData = event.clipboardData;

    if (!clipboardData) {
      return;
    }

    console.log('========== PASTE ==========');

    /*
     * ============================================
     * 1. Revisar los ITEMS del portapapeles
     * ============================================
     *
     * Esta es la parte más importante para capturas
     * realizadas con la Herramienta de Recortes de Windows.
     *
     * Una captura puede no aparecer en clipboardData.files,
     * pero sí aparecer como:
     *
     * item.kind === 'file'
     * item.type === 'image/png'
     */

    for (let i = 0; i < clipboardData.items.length; i++) {

      const item = clipboardData.items[i];

      console.log('Clipboard item:',i,'kind:',item.kind,'type:',item.type);

      /*
       * ============================================
       * IMAGEN
       * ============================================
       */

      if (item.kind === 'file' && item.type.startsWith('image/')) {

        const file = item.getAsFile();

        if (!file) {
          continue;
        }

        console.log('🖼️ Imagen encontrada en clipboard');
        console.log('Tipo:', file.type);
        console.log('Tamaño:', file.size);
        console.log('Nombre:', file.name);

        /*
         * Evitamos que la imagen se intente pegar
         * dentro del textarea.
         */
        event.preventDefault();

        /*
         * Algunas capturas de Windows pueden venir
         * sin un nombre de archivo.
         *
         * Creamos uno para mantener un comportamiento
         * uniforme en el backend.
         */

        const imageFile = new File([file], file.name || `captura-${Date.now()}.png`,{
            type: file.type || 'image/png'
          }
        );

        /*
         * Procesamos el archivo.
         */
        this.processSelectedFile(imageFile);

        console.log('✅ Imagen enviada a processSelectedFile');

        return;
      }
    }


    /*
     * ============================================
     * 2. Revisar archivos normales
     * ============================================
     *
     * Esto cubre archivos copiados desde el explorador
     * de Windows u otras aplicaciones.
     */

    const files = clipboardData.files;

    if (files && files.length > 0) {

      const file = files[0];

      console.log('📁 Archivo encontrado en clipboard');
      console.log('Nombre:', file.name);
      console.log('Tipo:', file.type);
      console.log('Tamaño:', file.size);

      event.preventDefault();

      this.processSelectedFile(file);

      return;
    }


    /*
     * ============================================
     * 3. Si llegamos aquí, probablemente es texto
     * ============================================
     *
     * No hacemos event.preventDefault().
     *
     * Por lo tanto, el navegador permitirá que el
     * textarea pegue el texto normalmente.
     */

    console.log('📝 Clipboard contiene texto o contenido no compatible');

  }


  // =========================================================
  // ID CONVERSACIÓN
  // =========================================================

  private getConversationId(conversation: any): string | null {

    return (conversation?.conversationId || conversation?.id || null);

  }


  // =========================================================
  // CARGAR CONVERSACIÓN
  // =========================================================

  private loadConversation(conversationId: string, requestVersion: number): void {

    this.loading = true;

    this.errorMessage = null;

    const summary = this.conversation;

    this.conversationService.getConversation(conversationId).subscribe({

        next: (response) => {

          if (requestVersion !== this.loadRequestVersion) {

            return;

          }

          const responseId = this.getConversationId(response) || conversationId;

          const contact = {...(response?.contact || {}), id:
              response?.contact?.id ||
              summary?.contactId ||
              summary?.contact?.id ||
              null,

            name:
              response?.contact?.name ||
              summary?.contactName ||
              summary?.contact?.name ||
              'Contacto sin nombre',

            phone:
              response?.contact?.phone ||
              summary?.phone ||
              summary?.contact?.phone ||
              null

          };


          this.conversation = {

            ...summary,

            ...response,

            id:
              responseId,

            conversationId:
              responseId,

            status:
              response?.status ||
              summary?.status,

            contact,

            messages:
              Array.isArray(
                response?.messages
              )
                ? response.messages
                : []

          };


          this.sortMessagesByDate();


          this.loading = false;


          this.cd.detectChanges();


          // Carga imágenes, videos, audio,
          // documentos, stickers, etc.
          this.loadConversationMedia();


          this.subscribeToConversation(
            conversationId
          );


          this.scrollToBottom();

          this.updateConversationPresence();
        },

        error: (error) => {


          if (
            requestVersion !==
            this.loadRequestVersion
          ) {

            return;

          }


          console.error(
            'Error obteniendo conversación:',
            error
          );


          this.loading = false;


          this.errorMessage =
            error?.error?.message ||
            'No fue posible cargar la conversación.';


          this.cd.detectChanges();

        }

      });

  }

  private updateConversationPresence(): void {

    const conversationId =
      this.getConversationId(this.conversation);

    const shouldBeActive =
      !!conversationId &&
      !this.loading &&
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible';

    if (shouldBeActive) {

      if (this.presenceConversationId === conversationId) {
        return;
      }

      this.presenceConversationId = conversationId!;

      return;
    }

  }

  toggleActionsMenu(): void {
    this.actionsMenuOpen = !this.actionsMenuOpen;
  }


  // =========================================================
  // TOMAR CONVERSACIÓN
  // =========================================================

  public takeConversation(): void {

    const conversationId =
      this.getConversationId(
        this.conversation
      );


    if (
      !conversationId ||
      this.takingConversation ||
      this.conversation?.status !== 'BOT'
    ) {

      return;

    }


    this.takingConversation = true;

    this.errorMessage = null;


    this.conversationService
      .takeConversation(
        conversationId
      )
      .subscribe({

        next: (response) => {


          const currentContact =
            this.conversation?.contact;


          const currentMessages =
            Array.isArray(
              this.conversation?.messages
            )
              ? this.conversation.messages
              : [];


          this.conversation = {

            ...this.conversation,

            ...(response || {}),

            id:
              response?.id ||
              conversationId,

            conversationId,

            status:
              response?.status ||
              'HUMAN',

            contact:
              response?.contact ||
              currentContact,

            messages:
              Array.isArray(
                response?.messages
              )
                ? response.messages
                : currentMessages

          };


          this.sortMessagesByDate();


          this.takingConversation = false;

          this.errorMessage = null;


          this.cd.detectChanges();


          this.loadConversationMedia();


          this.scrollToBottom();

        },


        error: (error) => {

          console.error(
            'Error tomando conversación:',
            error
          );


          this.takingConversation = false;


          this.errorMessage =
            error?.error?.message ||
            'No fue posible tomar la conversación.';


          this.cd.detectChanges();

        }

      });

  }


  // =========================================================
  // FECHA DEL MENSAJE
  // =========================================================

  private getMessageTimestamp(
    message: any
  ): number {

    if (!message?.createdAt) {

      return 0;

    }


    const timestamp =
      new Date(
        message.createdAt
      ).getTime();


    return Number.isFinite(
      timestamp
    )
      ? timestamp
      : 0;

  }


  private sortMessagesByDate(): void {

    if (
      !Array.isArray(
        this.conversation?.messages
      )
    ) {

      return;

    }


    this.conversation.messages.sort(
      (a: any, b: any) =>
        this.getMessageTimestamp(a) -
        this.getMessageTimestamp(b)
    );

  }


  // =========================================================
  // MULTIMEDIA
  // =========================================================

  /**
   * Determina si el mensaje contiene un archivo
   * que debe solicitarse al backend.
   */
  public isMediaMessage(
    message: any
  ): boolean {

    const type =
      message?.type;


    return (
      type === 'IMAGE' ||
      type === 'VIDEO' ||
      type === 'AUDIO' ||
      type === 'DOCUMENT' ||
      type === 'STICKER'
    );

  }


  /**
   * Carga todo el multimedia existente en la conversación.
   */
  private loadConversationMedia(): void {

    const messages =
      this.conversation?.messages;


    if (!Array.isArray(messages)) {

      return;

    }


    messages.forEach(
      (message: any) => {

        if (
          this.isMediaMessage(message)
        ) {

          this.loadMedia(
            message
          );

        }

      }
    );

  }


  /**
   * Descarga un multimedia y crea un ObjectURL.
   *
   * Nunca solicita dos veces el mismo archivo.
   */
  private loadMedia(
    message: any
  ): void {

    const whatsappMessageId =
      message?.whatsappMessageId;


    if (
      !whatsappMessageId ||
      !this.isMediaMessage(message)
    ) {

      return;

    }


    if (
      this.mediaUrls.has(
        whatsappMessageId
      ) ||
      this.loadingMedia.has(
        whatsappMessageId
      )
    ) {

      return;

    }


    this.loadingMedia.add(
      whatsappMessageId
    );


    this.mediaErrors.delete(
      whatsappMessageId
    );


    this.servicesWhatsapp
      .getMessageMedia(
        whatsappMessageId
      )
      .subscribe({

        next: (blob) => {


          this.loadingMedia.delete(
            whatsappMessageId
          );


          if (
            !blob ||
            blob.size === 0
          ) {

            this.mediaErrors.add(
              whatsappMessageId
            );

            this.cd.detectChanges();

            return;

          }

          const shouldStickToBottom = this.isNearBottom();


          const url =
            URL.createObjectURL(
              blob
            );


          this.mediaUrls.set(
            whatsappMessageId,
            url
          );


          this.cd.detectChanges();


          /**
           * Una imagen puede cambiar la altura
           * total del chat. Solo seguimos el cambio
           * si el usuario ya estaba cerca del final.
           */
          if (shouldStickToBottom) {
            this.scrollToBottom();
          }

        },


        error: (error) => {

          console.error(
            'Error cargando multimedia:',
            whatsappMessageId,
            error
          );


          this.loadingMedia.delete(
            whatsappMessageId
          );


          this.mediaErrors.add(
            whatsappMessageId
          );


          this.cd.detectChanges();

        }

      });

  }


  /**
   * URL temporal del archivo.
   */
  public getMediaUrl(
    message: any
  ): string | null {

    const whatsappMessageId =
      message?.whatsappMessageId;


    if (!whatsappMessageId) {

      return null;

    }


    return (
      this.mediaUrls.get(
        whatsappMessageId
      ) ||
      null
    );

  }


  /**
   * Indica si el archivo está cargando.
   */
  public isMediaLoading(
    message: any
  ): boolean {

    const whatsappMessageId =
      message?.whatsappMessageId;


    if (!whatsappMessageId) {

      return false;

    }


    return this.loadingMedia.has(
      whatsappMessageId
    );

  }


  /**
   * Indica si ocurrió un error.
   */
  public hasMediaError(
    message: any
  ): boolean {

    const whatsappMessageId =
      message?.whatsappMessageId;


    if (!whatsappMessageId) {

      return false;

    }


    return this.mediaErrors.has(
      whatsappMessageId
    );

  }


  /**
   * Permite intentar nuevamente.
   */
  public retryMedia(
    message: any
  ): void {

    const whatsappMessageId =
      message?.whatsappMessageId;


    if (!whatsappMessageId) {

      return;

    }


    this.mediaErrors.delete(
      whatsappMessageId
    );


    this.loadMedia(
      message
    );

  }


  // =========================================================
  // DESCARGAR MULTIMEDIA
  // =========================================================

  public downloadMedia(
    message: any
  ): void {

    const whatsappMessageId =
      message?.whatsappMessageId;


    if (!whatsappMessageId) {

      return;

    }


    /**
     * Si ya tenemos el Blob cargado,
     * reutilizamos su URL.
     */
    const existingUrl =
      this.getMediaUrl(
        message
      );


    if (existingUrl) {

      this.triggerDownload(
        existingUrl,
        this.getMediaFileName(
          message
        )
      );

      return;

    }


    /**
     * Si todavía no está cargado,
     * lo solicitamos al backend.
     */
    this.servicesWhatsapp
      .getMessageMedia(
        whatsappMessageId
      )
      .subscribe({

        next: (blob) => {

          const url =
            URL.createObjectURL(
              blob
            );


          this.triggerDownload(
            url,
            this.getMediaFileName(
              message
            )
          );


          /**
           * Esta URL solamente se utilizó
           * para la descarga.
           */
          setTimeout(
            () => {
              URL.revokeObjectURL(
                url
              );
            },
            1000
          );

        },


        error: (error) => {

          console.error(
            'Error descargando multimedia:',
            error
          );


          this.errorMessage =
            'No fue posible descargar el archivo.';


          this.cd.detectChanges();

        }

      });

  }


  private triggerDownload(
    url: string,
    fileName: string
  ): void {

    const anchor =
      document.createElement(
        'a'
      );


    anchor.href =
      url;


    anchor.download =
      fileName;


    anchor.style.display =
      'none';


    document.body.appendChild(
      anchor
    );


    anchor.click();


    anchor.remove();

  }


  // =========================================================
  // ABRIR DOCUMENTO
  // =========================================================

  public openMedia(
    message: any
  ): void {

    const url =
      this.getMediaUrl(
        message
      );


    if (!url) {

      return;

    }


    window.open(
      url,
      '_blank',
      'noopener,noreferrer'
    );

  }


  // =========================================================
  // NOMBRE ARCHIVO
  // =========================================================

  public getMediaFileName(
    message: any
  ): string {

    if (
      message?.fileName &&
      message.fileName.trim()
    ) {

      return message.fileName;

    }


    const type =
      message?.type;


    const mimeType =
      message?.mimeType ||
      '';


    const extension =
      this.getExtensionFromMimeType(
        mimeType
      );


    switch (type) {

      case 'IMAGE':

        return `imagen${extension}`;

      case 'VIDEO':

        return `video${extension}`;

      case 'AUDIO':

        return `audio${extension}`;

      case 'STICKER':

        return `sticker${extension}`;

      case 'DOCUMENT':

        return `documento${extension}`;

      default:

        return `archivo${extension}`;

    }

  }


  private getExtensionFromMimeType(
    mimeType: string
  ): string {

    const normalized =
      mimeType
        ?.toLowerCase()
        .split(';')[0]
        .trim();


    switch (normalized) {

      case 'image/jpeg':
        return '.jpg';

      case 'image/png':
        return '.png';

      case 'image/webp':
        return '.webp';

      case 'image/gif':
        return '.gif';

      case 'video/mp4':
        return '.mp4';

      case 'video/3gpp':
        return '.3gp';

      case 'audio/mpeg':
        return '.mp3';

      case 'audio/ogg':
        return '.ogg';

      case 'audio/mp4':
        return '.m4a';

      case 'audio/aac':
        return '.aac';

      case 'application/pdf':
        return '.pdf';

      case 'application/msword':
        return '.doc';

      case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
        return '.docx';

      case 'application/vnd.ms-excel':
        return '.xls';

      case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
        return '.xlsx';

      default:
        return '';

    }

  }


  // =========================================================
  // LIMPIAR MULTIMEDIA
  // =========================================================

  private clearMedia(): void {

    this.mediaUrls.forEach(
      (url) => {

        URL.revokeObjectURL(
          url
        );

      }
    );


    this.mediaUrls.clear();

    this.loadingMedia.clear();

    this.mediaErrors.clear();

  }


  // =========================================================
  // WEBSOCKET
  // =========================================================

  private subscribeToConversation(
    conversationId: string
  ): void {

    if (!conversationId) {

      return;

    }


    if (
      this.subscribedConversationId ===
      conversationId
    ) {

      return;

    }


    this.unsubscribeFromConversation();


    this.subscribedConversationId =
      conversationId;


    this.websocketConnected =
      false;


    console.log(
      'Conectando chat al WebSocket:',
      conversationId
    );


    this.conversationSubscription =
      this.servicesWebsocket
        .subscribeToConversation(
          conversationId
        )
        .subscribe({

          next: (message) => {


            if (
              this.getConversationId(
                this.conversation
              ) !== conversationId
            ) {

              return;

            }


            this.websocketConnected =
              true;


            this.handleRealtimeMessage(
              message
            );

          },


          error: (error) => {

            console.error(
              'Error escuchando conversación por WebSocket:',
              error
            );


            this.websocketConnected =
              false;


            this.cd.detectChanges();

          },


          complete: () => {

            this.websocketConnected =
              false;


            this.cd.detectChanges();

          }

        });

  }


  // =========================================================
  // MENSAJE EN TIEMPO REAL
  // =========================================================

  private handleRealtimeMessage(
    message: any
  ): void {

    if (!message) {

      return;

    }


    if (
      !Array.isArray(
        this.conversation?.messages
      )
    ) {

      this.conversation.messages = [];

    }


    if (
      this.messageAlreadyExists(
        message
      )
    ) {

      return;

    }

    const shouldStickToBottom = this.isNearBottom();


    this.conversation.messages.push(
      message
    );


    this.sortMessagesByDate();


    /**
     * Si el mensaje que acaba de llegar
     * contiene multimedia, lo cargamos.
     */
    if (
      this.isMediaMessage(
        message
      )
    ) {

      this.loadMedia(
        message
      );

    }


    this.cd.detectChanges();


    if (shouldStickToBottom) {
      this.scrollToBottom();
    }

  }


  // =========================================================
  // DUPLICADOS
  // =========================================================

  private messageAlreadyExists(
    message: any
  ): boolean {

    if (
      !Array.isArray(
        this.conversation?.messages
      )
    ) {

      return false;

    }


    return this.conversation.messages.some(
      (
        existingMessage: any
      ) => {


        if (
          existingMessage?.id &&
          message?.id
        ) {

          return (
            existingMessage.id ===
            message.id
          );

        }


        if (
          existingMessage?.whatsappMessageId &&
          message?.whatsappMessageId
        ) {

          return (
            existingMessage.whatsappMessageId ===
            message.whatsappMessageId
          );

        }


        return (

          existingMessage?.body ===
          message?.body &&

          existingMessage?.direction ===
          message?.direction &&

          existingMessage?.createdAt ===
          message?.createdAt

        );

      }
    );

  }


  // =========================================================
  // ENVIAR MENSAJE
  // =========================================================

  public sendMessage(): void {

    const text = this.messageText.trim();

    const conversationId =
      this.getConversationId(this.conversation);

    /*
     * Validamos que exista la conversación
     */
    if (!conversationId) {

      return;

    }

    /*
     * La conversación debe estar siendo atendida
     */
    if (this.conversation?.status !== 'HUMAN') {

      this.errorMessage =
        'Debes atender la conversación antes de enviar mensajes.';

      return;

    }

    /*
     * Evitamos múltiples envíos
     */
    if (this.sending || this.loading) {

      return;

    }

    /*
     * =====================================================
     * SI HAY ARCHIVO
     * =====================================================
     */
    if (this.selectedFile) {

      this.sendMedia(
        conversationId,
        this.selectedFile,
        text || null
      );

      return;

    }

    /*
     * =====================================================
     * SI ES SOLAMENTE TEXTO
     * =====================================================
     */
    if (!text) {

      return;

    }

    this.sendText(
      conversationId,
      text
    );

  }

  /**
   * =====================================================
   * SELECCIONAR ARCHIVO
   * =====================================================
   */
  public onFileSelected(event: Event): void {

    const input = event.target as HTMLInputElement;

    if (
      !input.files ||
      input.files.length === 0
    ) {
      return;
    }

    const file = input.files[0];

    /*
    * Enviamos el archivo al método común
    * de procesamiento.
    */
    this.processSelectedFile(file);

    /*
    * Limpiamos el input para permitir
    * seleccionar nuevamente el mismo archivo.
    */
    input.value = '';
  }

  private processSelectedFile(file: File): void {

    /*
     * ============================================
     * Límite de seguridad del frontend
     * ============================================
     *
     * 100 MB
     */

    const maxSize = 100 * 1024 * 1024;

    if (file.size > maxSize) {

      this.errorMessage =
        'El archivo no puede superar los 100 MB.';

      return;
    }

    /*
     * Archivo válido
     */

    this.errorMessage = null;

    this.selectedFile = file;

  }


  /**
   * =====================================================
   * ELIMINAR ARCHIVO SELECCIONADO
   * =====================================================
   */
  public removeSelectedFile(
    input: HTMLInputElement
  ): void {

    this.selectedFile = null;

    input.value = '';

  }


  /**
   * =====================================================
   * FORMATEAR TAMAÑO DEL ARCHIVO
   * =====================================================
   */
  public formatFileSize(
    size: number
  ): string {

    if (size < 1024) {

      return `${size} B`;

    }

    if (size < 1024 * 1024) {

      return `${(size / 1024).toFixed(1)} KB`;

    }

    return `${(
      size /
      (1024 * 1024)
    ).toFixed(1)} MB`;

  }


  public sendRecordedAudio(): void {
    const conversationId =
      this.getConversationId(this.conversation);

    if (
      !conversationId ||
      !this.recordedAudio ||
      this.sending ||
      this.loading ||
      this.isRecording
    ) {
      return;
    }

    if (this.conversation?.status !== 'HUMAN') {
      this.audioError =
        'Debes atender la conversación antes de enviar audios.';
      return;
    }

    const audio = this.recordedAudio;

    const extension = audio.type.includes('ogg')
      ? 'ogg'
      : audio.type.includes('mp4')
        ? 'm4a'
        : 'webm';

    const file = new File(
      [audio],
      `audio-${Date.now()}.${extension}`,
      { type: audio.type }
    );

    this.sending = true;
    this.audioError = null;
    this.errorMessage = null;

    this.conversationService
      .sendAudio(conversationId, file)
      .subscribe({
        next: message => {
          this.addMessageToConversation(message);

          this.recordedAudio = null;
          this.clearAudioPreview();
          this.audioChunks = [];
          this.recordingSeconds = 0;

          this.sending = false;
          this.cd.detectChanges();
          this.scrollToBottom();
        },

        error: error => {
          console.error('Error enviando audio:', error);

          this.audioError =
            error?.error?.message ||
            'No fue posible enviar el audio.';

          this.sending = false;
          this.cd.detectChanges();
        }
      });
  }



  // =========================================================
  // INICIAR GRABACIÓN
  // =========================================================

  public async startRecording(): Promise<void> {
    if (
      this.sending ||
      this.loading ||
      this.isRecording ||
      this.conversation?.status !== 'HUMAN'
    ) {
      return;
    }

    this.clearAudioPreview();
    this.audioError = null;

    try {
      this.audioStream =
        await navigator.mediaDevices.getUserMedia({
          audio: true
        });

      const supportedTypes = [
        'audio/ogg;codecs=opus',
        'audio/webm;codecs=opus',
        'audio/mp4'
      ];

      const mimeType = supportedTypes.find(type =>
        MediaRecorder.isTypeSupported(type)
      );

      this.mediaRecorder = new MediaRecorder(
        this.audioStream,
        mimeType ? { mimeType } : undefined
      );

      this.audioChunks = [];
      this.recordingSeconds = 0;

      this.mediaRecorder.ondataavailable = event => {
        if (event.data.size > 0) {
          this.audioChunks.push(event.data);
        }
      };

      this.mediaRecorder.onstop = () => {
        const mime = this.mediaRecorder?.mimeType
          || 'application/octet-stream';

        const audio = new Blob(this.audioChunks, {
          type: mime
        });

        if (audio.size > 0) {
          this.recordedAudio = audio;
          this.audioPreviewUrl =
            URL.createObjectURL(audio);
        }

        this.releaseAudioStream();
        this.cd.detectChanges();
      };

      this.mediaRecorder.start();
      this.isRecording = true;

      this.recordingInterval = setInterval(() => {
        this.recordingSeconds++;
        this.cd.detectChanges();
      }, 1000);

    } catch (error) {
      console.error('Error iniciando grabación:', error);

      this.audioError =
        'No se pudo acceder al micrófono. Revisa los permisos del navegador.';

      this.releaseAudioStream();
      this.isRecording = false;
      this.cd.detectChanges();
    }
  }


  // =========================================================
  // DETENER GRABACIÓN
  // =========================================================

  public stopRecording(): void {
    if (
      this.mediaRecorder &&
      this.mediaRecorder.state !== 'inactive'
    ) {
      this.mediaRecorder.stop();
    }

    this.isRecording = false;
    this.clearRecordingInterval();
  }


  // =========================================================
  // CANCELAR Y DESCARTAR AUDIO
  // =========================================================

  public cancelRecording(): void {
    this.isRecording = false;
    this.clearRecordingInterval();

    if (
      this.mediaRecorder &&
      this.mediaRecorder.state !== 'inactive'
    ) {
      this.mediaRecorder.onstop = null;
      this.mediaRecorder.stop();
    }

    this.audioChunks = [];
    this.recordedAudio = null;

    this.clearAudioPreview();
    this.releaseAudioStream();

    this.mediaRecorder = null;
    this.audioError = null;
  }


  // =========================================================
  // LIBERAR MICRÓFONO
  // =========================================================

  private releaseAudioStream(): void {
    this.audioStream?.getTracks().forEach(track => {
      track.stop();
    });

    this.audioStream = null;
  }


  // =========================================================
  // LIMPIAR TEMPORIZADOR
  // =========================================================

  private clearRecordingInterval(): void {
    if (this.recordingInterval !== null) {
      clearInterval(this.recordingInterval);
      this.recordingInterval = null;
    }
  }


  // =========================================================
  // LIBERAR URL DEL REPRODUCTOR
  // =========================================================

  private clearAudioPreview(): void {
    if (this.audioPreviewUrl) {
      URL.revokeObjectURL(this.audioPreviewUrl);
    }

    this.audioPreviewUrl = null;
  }


  // =========================================================
  // FORMATEAR DURACIÓN
  // =========================================================

  public getRecordingTime(): string {
    const minutes = Math.floor(this.recordingSeconds / 60);
    const seconds = this.recordingSeconds % 60;

    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }



  /**
   * =====================================================
   * ENVIAR TEXTO
   * =====================================================
   */
  private sendText(
    conversationId: string,
    text: string
  ): void {

    this.sending = true;

    this.errorMessage = null;

    this.conversationService
      .sendMessage(
        conversationId,
        text
      )
      .subscribe({

        next: (message) => {

          this.addMessageToConversation(message);

          this.messageText = '';

          this.sending = false;

          this.cd.detectChanges();

          this.scrollToBottom();

        },

        error: (error) => {

          console.error(
            'Error enviando mensaje:',
            error
          );

          this.errorMessage =
            error?.error?.message ||
            'No fue posible enviar el mensaje.';

          this.sending = false;

          this.cd.detectChanges();

        }

      });

  }


  /**
   * =====================================================
   * ENVIAR ARCHIVO
   * =====================================================
   */
  private sendMedia(
    conversationId: string,
    file: File,
    caption: string | null
  ): void {

    this.sending = true;

    this.errorMessage = null;

    this.conversationService
      .sendMedia(
        conversationId,
        file,
        caption
      )
      .subscribe({

        next: (message) => {

          this.addMessageToConversation(message);

          /*
           * Limpiamos el archivo seleccionado
           */
          this.selectedFile = null;

          /*
           * Limpiamos el texto/caption
           */
          this.messageText = '';

          this.sending = false;

          this.cd.detectChanges();

          this.scrollToBottom();

        },

        error: (error) => {

          console.error(
            'Error enviando archivo:',
            error
          );

          this.errorMessage =
            error?.error?.message ||
            'No fue posible enviar el archivo.';

          this.sending = false;

          this.cd.detectChanges();

        }

      });

  }


  /**
   * =====================================================
   * AGREGAR MENSAJE A LA CONVERSACIÓN
   * =====================================================
   */
  private addMessageToConversation(
    message: any
  ): void {

    if (
      !Array.isArray(
        this.conversation?.messages
      )
    ) {

      this.conversation.messages = [];

    }

    if (
      !this.messageAlreadyExists(
        message
      )
    ) {

      this.conversation.messages.push(
        message
      );

    }

    this.sortMessagesByDate();

    /*
     * Si es un mensaje multimedia,
     * cargamos la información correspondiente.
     */
    if (
      this.isMediaMessage(
        message
      )
    ) {

      this.loadMedia(
        message
      );

    }

  }


  // =========================================================
  // ENTER
  // =========================================================

  public onKeyDown(
    event: KeyboardEvent
  ): void {

    if (
      event.key === 'Enter' &&
      !event.shiftKey
    ) {

      event.preventDefault();


      if (
        this.conversation?.status ===
        'HUMAN'
      ) {

        this.sendMessage();

      }

    }

  }


  // =========================================================
  // DIRECCIÓN
  // =========================================================

  public isOutgoing(
    message: any
  ): boolean {

    return (

      message?.direction ===
      'OUTBOUND' ||

      message?.direction ===
      'OUTGOING'

    );

  }


  // =========================================================
  // CANCELAR WEBSOCKET
  // =========================================================

  private unsubscribeFromConversation(): void {

    if (
      this.conversationSubscription
    ) {

      this.conversationSubscription
        .unsubscribe();


      this.conversationSubscription =
        null;

    }


    if (
      this.subscribedConversationId
    ) {

      this.servicesWebsocket
        .unsubscribeFromConversation(
          this.subscribedConversationId
        );

    }


    this.subscribedConversationId =
      null;


    this.websocketConnected =
      false;

  }


  // =========================================================
  // SCROLL
  // =========================================================

  private scrollToBottom(): void {

    setTimeout(
      () => {

        const container =
          this.elementRef
            .nativeElement
            .querySelector(
              '.chat-messages'
            ) as HTMLElement | null;


        if (!container) {

          return;

        }


        container.scrollTop =
          container.scrollHeight;

      },
      50
    );

  }

  private isNearBottom(): boolean {
    const container = this.elementRef.nativeElement.querySelector(
      '.chat-messages'
    ) as HTMLElement | null;

    if (!container) {
      return true;
    }

    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;

    return distanceFromBottom <= 120;
  }


  // =========================================================
  // SEPARADORES DE FECHA
  // =========================================================

  public shouldShowDateSeparator(
    index: number
  ): boolean {

    const messages =
      this.conversation?.messages;


    if (
      !Array.isArray(messages) ||
      !messages[index]?.createdAt
    ) {

      return false;

    }


    if (index === 0) {

      return true;

    }


    const current =
      new Date(
        messages[index].createdAt
      );


    const previous =
      new Date(
        messages[index - 1].createdAt
      );


    return (

      current.getFullYear() !==
      previous.getFullYear() ||

      current.getMonth() !==
      previous.getMonth() ||

      current.getDate() !==
      previous.getDate()

    );

  }


  public getDateLabel(
    createdAt: string
  ): string {

    const date =
      new Date(
        createdAt
      );


    const today =
      new Date();


    const yesterday =
      new Date();


    yesterday.setDate(
      today.getDate() - 1
    );


    if (
      this.isSameDay(
        date,
        today
      )
    ) {

      return 'HOY';

    }


    if (
      this.isSameDay(
        date,
        yesterday
      )
    ) {

      return 'AYER';

    }


    return date.toLocaleDateString(
      'es-CO',
      {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
      }
    );

  }


  private isSameDay(
    first: Date,
    second: Date
  ): boolean {

    return (

      first.getFullYear() ===
      second.getFullYear() &&

      first.getMonth() ===
      second.getMonth() &&

      first.getDate() ===
      second.getDate()

    );

  }


  /**
   * =====================================================
   * DEVOLVER CONVERSACIÓN AL BOT
   * =====================================================
   */
  public returnConversationToBot(): void {

    this.actionsMenuOpen = false;

    /*
     * Obtenemos el ID de la conversación actual.
     */
    const conversationId =
      this.getConversationId(
        this.conversation
      );


    /*
     * Si no existe conversación,
     * no hacemos nada.
     */
    if (!conversationId) {

      this.errorMessage =
        'No se encontró la conversación.';

      return;

    }


    /*
     * Solo permitimos esta acción
     * cuando la conversación está en HUMAN.
     */
    if (
      this.conversation?.status !== 'HUMAN'
    ) {

      this.errorMessage =
        'La conversación no está siendo atendida por un vendedor.';

      return;

    }


    /*
     * Evitamos enviar varias solicitudes
     * al mismo tiempo.
     */
    if (
      this.returningToBot ||
      this.sending ||
      this.loading
    ) {

      return;

    }


    /*
     * Activamos estado de carga.
     */
    this.returningToBot = true;

    this.errorMessage = null;


    /*
     * Llamamos al servicio Angular.
     */
    this.conversationService
      .returnToBot(conversationId)
      .subscribe({

        next: (conversation) => {

          console.log(
            'Conversación devuelta al BOT:',
            conversation
          );


          /*
           * Actualizamos la conversación local.
           *
           * Si el backend devuelve la conversación
           * completa, aprovechamos esa respuesta.
           */
          if (conversation) {

            this.conversation =
              conversation;

          } else {

            /*
             * Si el endpoint no devuelve
             * la conversación completa,
             * actualizamos solamente el estado.
             */
            this.conversation.status =
              'BOT';

          }


          /*
           * Nos aseguramos de que el estado
           * quede actualizado localmente.
           */
          if (
            this.conversation
          ) {

            this.conversation.status =
              'BOT';

          }


          this.returningToBot = false;


          /*
           * Actualizamos la vista.
           */
          this.cd.detectChanges();


          /*
           * Mostramos el cambio en consola
           * para la primera prueba.
           */
          console.log(
            'Estado actual:',
            this.conversation?.status
          );

        },


        error: (error) => {

          console.error(
            'Error devolviendo conversación al BOT:',
            error
          );


          this.errorMessage =
            error?.error?.message ||
            'No fue posible devolver la conversación al BOT.';


          this.returningToBot = false;


          this.cd.detectChanges();

        }

      });

  }


  // =========================================================
  // DESTRUIR
  // =========================================================

  ngOnDestroy(): void {

    this.loadRequestVersion++;


    this.unsubscribeFromConversation();


    /**
     * Muy importante:
     *
     * libera todas las blob URLs generadas
     * durante la vida del componente.
     */
    this.clearMedia();

    this.cancelRecording();
    this.clearRecordingInterval();
    this.clearAudioPreview();

  }

}
