# Alıcılar ve satıcılar: araştırma notu

English version: [README.md](README.md)

**Fikir (Cahit'in).** Binance her dakika için takerların ne kadar para alıp (satış emrini yiyerek) ne kadar sattığını
(alış emrini yiyerek) ayrı verir. DollarBars ikisini de kullanmıyordu. Para grafiğinde her mum aynı parayı tutar; bu yüzden
"hacmin" mumları birbirinden ayıran tek parçası bu ayrımdır. Cahit'in sorusu: satıcıların baskın olduğu ama fiyatın
her zamanki kadar düşmediği bir mum, emirleriyle bekleyen insanların (defterde ve kafalarında) ne düşündüğünü söyler mi?

**Veri.** 2020–26 Binance 1 dakikalık mumlarından, günde yaklaşık 48 para mumu ve her mumda takerların aldığı para:

| Set | Piyasalar | Kullanım |
|---|---|---|
| İlk 21 | BTC, ETH, SOL, BNB, XRP, DOGE, ADA, LINK, AVAX, DOT, TRX, LTC, ATOM, BCH, ETC, FIL, FTT, LUNA, MATIC, UNI, XLM | keşif |
| Yeni A (22) | AAVE, ALGO, AXS, CHZ, COMP, CRV, DASH, EGLD, ENJ, EOS, GALA, HBAR, ICP, INJ, MANA, NEAR, NEO, SAND, SUSHI, THETA, VET, ZEC | doğrulama, daha önce başka sorular için kullanıldı |
| Yeni B (22) | XTZ, KSM, RUNE, ZIL, ONE, IOTA, QTUM, ICX, BAT, ZRX, KAVA, GRT, 1INCH, SNX, MKR, YFI, LRC, CELO, IOTX, ANKR, RVN, ONT | doğrulama, bu çalışmadan önce hiçbir şey için kullanılmadı |

Aşağıdaki her kural ilk 21'de keşiften sonra ve yeni setler o soru için okunmadan önce yazıldı. Yeni B bu çalışma için
`research/flow-data` dalındaki işle indirildi.

**Model.** Her mumun hareketi (kapanış/açılış logu, piyasanın her zamanki hareketi biriminde) dengesizliğiyle
(alınan eksi satılan, mumun payı olarak, −1 … +1) karşılaştırılır. Yalnızca önceki mumlarla yapılan sürekli bir uyum, belli
bir dengesizliğin genelde ne kadar hareket getirdiğini söyler (birim başına yaklaşık 1,8 her zamanki hareket). Hareketin
**ödenen** kısmı akışın beklettiği kısımdır; **ödenmeyen** kısım geri kalanıdır. `src/domain/orderFlow.ts`
(`FlowSplitter`) uygulamanın kullandığı kodun aynısıdır.

## Tutanlar

**1. Hareketin ödenmeyen kısmı, ödenen kısmından daha çok geri verilir.** Son 96 mumdaki (yaklaşık iki gün) hareketin,
sonraki 24 mumdaki (yaklaşık yarım gün) hareketle kısmi sıra korelasyonu; her kısım diğerine göre kontrol edilmiş:

| Set | Dönem | Ödenmeyen | Ödenen | Ödenmeyenin < 0 olduğu piyasa |
|---|---|---|---|---|
| İlk 21 | 2020–22 / 2023–26 | −2,40 / −1,88 | −0,89 / −0,79 | 22'de 20 / 21'de 16 |
| Yeni A | 2020–22 / 2023–26 | **−2,58 / −2,51** | −1,92 / −0,28 | **22'de 20 / 22** |
| Yeni B | 2020–22 / 2023–26 | **−3,30 / −3,04** | −1,70 / −1,21 | **22'de 22 / 21** |

(Korelasyonlar ×100.) Hareketler sonraki saatlerde kısmen geri verilir; arkasında akış olmayan kısım en çok. Cahit'in
sezgisi tersinden: fiyat alıcılarının ödediğinden ileri gittiyse (satıcılar çekildiyse), ilk kaybedilen o kısım oluyor.

**2. Uçlarda maliyetten sonra da bir değeri var.** Gelen strateji *Unpaid move fade*: ödenmeyen kısım alışılmadık
derecede negatifken (500 mumda z −1,5'in altı) al, ortalamasının üstüne dönünce çık; bir sonraki açılışta dolum, taraf
başına 10 bp komisyon ve 2 bp kayma, zamanın yaklaşık dörtte birinde piyasada. Aynı kuralın tüm harekete uygulanmasıyla ve
piyasayı aynı süre tutmakla karşılaştırma (yıllık log büyüme):

| Set | Dönem | Ödenmeyeni sönümle, fark | Tüm hareketi sönümle, fark | Ödenmeyen sürümün kazandığı piyasa |
|---|---|---|---|---|
| İlk 21 | 2020–22 / 2023–26 | +0,231 / +0,054 | −0,171 / +0,029 | 14 / 12 |
| Yeni A | 2020–22 / 2023–26 | **+0,100 / +0,118** | +0,059 / +0,068 | 22'de 12 / 16 |
| Yeni B | 2020–22 / 2023–26 | **+0,151 / +0,086** | +0,049 / +0,030 | 22'de 17 / 15 |

Kural (yeni setlerden önce yazıldı): ayrım ancak ödenmeyen sürüm iki dönemde ve iki yeni sette tüm-hareket sürümünü
geçerse işe yarıyor sayılır. Geçti. Yine de 22'nin hepsinde değil 12–17'sinde kazanan, mütevazı bir üstünlük.

## Tutmayanlar

| Fikir | Sonuç | Neden uygulamada yok |
|---|---|---|
| Emilim olayları (Cahit'in): dengesizlik normalden çok uzak, mum ise ters yöne gitmiş ya da hiç gitmemiş | Sonraki hareket emilen tarafla yaklaşık yarı yarıya aynı yönde; dönemler arasında işaret değişti | Yön bilgisi yok |
| Hareketin üstüne akış, yön için (doğrusal) | İlk 21'de kısmi korelasyon +0,2 ile +0,4; Yeni A'da +0,23 / +0,42 (22'de 10 ve 11); Yeni B'de +1,05 / −0,33 | Kuralını geçemedi (iki dönemde pozitif, 22'de 13 piyasa, iki sette) |
| Tek yönlü akış → önümüzdeki saatler sakin mi çalkantılı mı | Son aralık, dolma hızı ve hareketten yapılan tahmine dengesizliği eklemek çoğu piyasada örnek dışı R²'yi düşürdü | Aralık ve hız bunu zaten söylüyor |
| Tempo Compass + akış (dengesizlik, CVD eksi fiyat ayrışması) | İlk 21, 2023–26: tempo tek başına +0,056 iken +0,055 ve +0,053; 2020–22'de daha kötü; Yeni B'de yine daha kötü | Tempoya bir şey katmıyor |
| Liquidity Map'i emilen akışla ağırlıklandırmak | İlk 21'de +5,3, varsayılan +5,9; Yeni A +3,5 = +3,5; Yeni B +1,6, varsayılan +1,3 | Sayıldığı yerde daha iyi değil |
| Liquidity Map'i "devam eden" mumlarla ağırlıklandırmak (fiyat akışın yönünde akıştan fazla gitmiş) | İlk 21 +6,3 / +5,9; Yeni A +4,3 / +3,5 (iki dönemde); Yeni B +1,6 / +1,3 ama 2020–22'de +4,3 / +4,4 | Kuralını kıl payı geçemedi |
| Liquidity Map'i pasif tarafa doğru sermek (satışta aşağı, alışta yukarı) | İlk 21 +5,2 / +4,9; Yeni A +3,5 / +3,3; Yeni B +1,6 / +1,8 | İlk iki sette daha kötü |

## Önceki bulgular, Yeni B'de yeniden

Cahit önceki turlardan yeniden bakılması gereken bir şey olup olmadığını sordu. Yeni B, hiçbirinin görmediği ilk set.

| Önceki bulgu | İlk 21 | Yeni A | Yeni B | Karar |
|---|---|---|---|---|
| Liquidity Map: fiyat koyu bantlardan açık boşluklara göre 2–3 kat yavaş geçer (hıza göre düzeltilmiş, ayrılma / geçme) | 2,1–2,9 / 2,6–2,7, 21'de 21 | 2,1–5,6 / 2,4–4,4, 22'de 22 | **2,0–6,6 / 2,4–5,2, 22'de 22** | 65 piyasanın hepsinde tutuyor |
| Liquidity Map: koyu bantlar fiyatı açıklardan daha çok geri çevirir (varsayılan, tutma oranı farkı) | +5,9 (21'de 21) | +3,5 (22'de 19) | +1,3 (22'de 14); 2020–22 +4,4, **2023–26 −0,8** | Zayıf; yardım metni artık hıza güvenmeyi söylüyor |
| Liquidity Map: aralık + gövde yerine yalnız aralık | +6,1 / +5,9 | +3,6 / +3,5 | +1,6 / +1,3, 2020–22 eşit | Alınmadı (eşit) |
| Tempo Compass, sabit %50'ye karşı, uzun geçmiş (2020–26 / 2023–26 / 2020–22) | | +0,048 / +0,073 (22'de 15) / +0,005 | +0,018 / **+0,046** (22'de 12) / −0,029 | 2023–26'da her sette önde, Yeni B'de 2020–22'de geride |
| Tempo Compass, grafiğin gördüğü gibi 90 gün | | +0,016 / +0,042 / −0,026 | +0,009 / +0,025 (22'de 13) / −0,019 | Aynı desen, daha küçük |

## Uygulamaya girenler

- Ayrım, Binance verdiği her yerde uygulamanın içinden akıyor: REST ve canlı dakikalar, kayıtlı geçmiş (daha önce
  kaydedilmiş piyasalar için bir kez yeniden indirilir), para mumları, replay ve scriptler. Diğer kaynaklar bunu vermiyor;
  hiçbir şey varmış gibi davranmıyor.
- **Mum ayrıntıları:** üzerine gelinen, dolmakta olan ve tüm görünüm için alınan / satılan.
- **İndikatörler** (Buyers and sellers): *Buyers vs sellers* (mum başına ve ortalaması), *Cumulative delta*, *Backed move*
  (ödenen ve ödenmeyen kısımlar, yüzde olarak).
- **Akış tarayıcı:** son saatte alınan pay, *Buyers* sıralaması ve ayrım hangi tarafın bastırdığını söylediğinde düz
  *Absorbing* yerine *Buyers absorbed* / *Sellers absorbed* (betimleyici; yön iddiası yok).
- **Scriptler:** `bar.buy`, `bar.sell`, `ta.delta()`, `ta.cvd()`, `ta.backed(length)`; örnekler *Unpaid move fade* (yeni)
  ve *Effort vs result* (artık emilen tarafı adlandırıyor).

## Yeniden üret

Komutlar İngilizce notta.
