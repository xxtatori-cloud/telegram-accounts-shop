import { ScreenHeader } from '../components/ui';
import { useApp } from '../context';
import { Icon } from '../icons';
import { copyToClipboard, openTelegramUrl } from '../telegram';

export function HelpScreen() {
  const { back, shop, toast } = useApp();

  const openLink = async (url: string | null, label: string) => {
    if (!url) {
      toast(`${label}: контакт не настроен.`, 'info');
      return;
    }
    if (!openTelegramUrl(url)) {
      const copied = await copyToClipboard(url);
      toast(copied ? 'Ссылка скопирована.' : 'Не удалось открыть ссылку.', copied ? 'info' : 'error');
    }
  };

  return (
    <div className="page page--nested screen">
      <ScreenHeader title="Помощь" subtitle="Правила покупки и контакты" onBack={back} />
      <div className="content-pad stack">
        <section className="card prose">
          <div className="card-head">
            <div className="card-head__icon">
              <Icon name="bag" size={20} />
            </div>
            <div>
              <h2>Как купить аккаунт</h2>
              <p>Покупка проходит в личном чате с продавцом</p>
            </div>
          </div>
          <ol className="prose-list">
            <li>Откройте карточку товара и посмотрите готовое сообщение администратору.</li>
            <li>Нажмите «Купить» — откроется личный чат с администратором, текст сообщения подставится в поле ввода.</li>
            <li>Отправьте сообщение и оплатите покупку так, как договоритесь с администратором.</li>
            <li>Дальнейшие шаги администратор подскажет в этом же чате.</li>
          </ol>
          <p className="prose-note">Автоматических списаний нет. Бот не принимает платежи и не выводит средства.</p>
        </section>

        <section className="card prose">
          <div className="card-head">
            <div className="card-head__icon">
              <Icon name="lock" size={20} />
            </div>
            <div>
              <h2>Безопасность</h2>
              <p>Коротко о важном</p>
            </div>
          </div>
          <ul className="prose-list prose-list--dots">
            <li>Оплачивайте покупку только тому администратору, с которым открылся чат по кнопке «Купить».</li>
            <li>Если администратор ещё не указал контакт, кнопка покажет ошибку — попробуйте позже.</li>
            <li>Оставить отзыв можно один раз по каждому подтверждённому заказу.</li>
          </ul>
        </section>

        <section className="card">
          <h2 className="card-title">Контакты</h2>
          <div className="stack stack--tight">
            <button type="button" className="btn btn-primary btn-block" onClick={() => void openLink(shop.sellerContactUrl, 'Продавец')}>
              <Icon name="send" size={19} /> Написать продавцу
            </button>
            {shop.sellerContactSecondaryUrl ? (
              <button type="button" className="btn btn-secondary btn-block" onClick={() => void openLink(shop.sellerContactSecondaryUrl, 'Второй контакт')}>
                <Icon name="send" size={18} /> Дополнительный контакт
              </button>
            ) : null}
            {shop.supportContactUrl && shop.supportContactUrl !== shop.sellerContactUrl ? (
              <button type="button" className="btn btn-secondary btn-block" onClick={() => void openLink(shop.supportContactUrl, 'Поддержка')}>
                <Icon name="help" size={18} /> Поддержка
              </button>
            ) : null}
            <button type="button" className="btn btn-secondary btn-block" onClick={() => void openLink(shop.reviewChannelUrl, 'Канал отзывов')}>
              <Icon name="star" size={18} /> Канал отзывов {shop.reviewChannel}
              <Icon name="external" size={16} />
            </button>
          </div>
          {!shop.sellerContactUrl ? (
            <p className="prose-note" style={{ marginTop: 12 }}>
              Контакт продавца ещё не настроен администратором. Покупка станет доступна после настройки.
            </p>
          ) : null}
        </section>
      </div>
    </div>
  );
}
