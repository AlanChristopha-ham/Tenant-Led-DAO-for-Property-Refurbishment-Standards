(define-constant ERR-NOT-AUTHORIZED u100)
(define-constant ERR-PROPOSAL-NOT-FOUND u101)
(define-constant ERR-PROPOSAL-CLOSED u102)
(define-constant ERR-ALREADY-VOTED u103)
(define-constant ERR-INSUFFICIENT-BALANCE u104)
(define-constant ERR-INVALID-STAKE u105)
(define-constant ERR-VOTING-NOT-STARTED u106)
(define-constant ERR-VOTING-ENDED u107)
(define-constant ERR-INVALID-THRESHOLD u108)
(define-constant ERR-WITHDRAW-FAILED u109)
(define-constant ERR-PROPOSAL-EXECUTED u110)

(define-constant ONE u1)
(define-constant VOTING-DELAY u144)
(define-constant VOTING-DURATION u1008)

(define-data-var next-proposal-id uint u1)

(define-map proposals
  uint
  {
    title: (string-ascii 120),
    description: (string-ascii 1000),
    proposer: principal,
    start-block: uint,
    end-block: uint,
    yes-votes: uint,
    no-votes: uint,
    total-staked: uint,
    executed: bool,
    threshold: uint,
    created-at: uint
  }
)

(define-map votes
  { proposal-id: uint, voter: principal }
  { stake: uint, support: bool }
)

(define-map voter-total-staked principal uint)

(define-read-only (get-proposal (id uint))
  (map-get? proposals id)
)

(define-read-only (get-vote (proposal-id uint) (voter principal))
  (map-get? votes { proposal-id: proposal-id, voter: voter })
)

(define-read-only (get-voter-total-staked (voter principal))
  (default-to u0 (map-get? voter-total-staked voter))
)

(define-read-only (is-voting-active (id uint))
  (match (map-get? proposals id)
    p (and (<= (get start-block p) block-height) (< block-height (get end-block p)))
    false)
)

(define-private (sqrt-uint (x uint))
  (let ((z (if (is-eq x u0) u0 u1))
        (r (if (< x u4) x (+ x ONE))))
    (let ((r (if (>= (* r r) x) (- r ONE) r)))
      (let ((r (if (>= (* (- r ONE) (- r ONE)) x) r (- r ONE))))
        (let ((r (if (>= (* (- r ONE) (- r ONE)) x) r (- r ONE))))
          r))))
)

(define-private (add-staked (voter principal) (amount uint))
  (let ((current (get-voter-total-staked voter)))
    (map-set voter-total-staked voter (+ current amount))
  )
)

(define-private (subtract-staked (voter principal) (amount uint))
  (let ((current (get-voter-total-staked voter)))
    (map-set voter-total-staked voter (- current amount))
  )
)

(define-public (create-proposal
    (title (string-ascii 120))
    (description (string-ascii 1000))
    (threshold uint))
  (let ((id (var-get next-proposal-id))
        (start (+ block-height VOTING-DELAY))
        (end (+ start VOTING-DURATION)))
    (asserts! (>= threshold u51) (err ERR-INVALID-THRESHOLD))
    (asserts! (<= threshold u100) (err ERR-INVALID-THRESHOLD))
    (map-insert proposals id
      {
        title: title,
        description: description,
        proposer: tx-sender,
        start-block: start,
        end-block: end,
        yes-votes: u0,
        no-votes: u0,
        total-staked: u0,
        executed: false,
        threshold: threshold,
        created-at: block-height
      }
    )
    (var-set next-proposal-id (+ id u1))
    (ok id)
  )
)

(define-public (vote (proposal-id uint) (support bool) (stake-amount uint))
  (let ((proposal (unwrap! (map-get? proposals proposal-id) (err ERR-PROPOSAL-NOT-FOUND))))
    (asserts! (not (get executed proposal)) (err ERR-PROPOSAL-CLOSED))
    (asserts! (>= block-height (get start-block proposal)) (err ERR-VOTING-NOT-STARTED))
    (asserts! (< block-height (get end-block proposal)) (err ERR-VOTING-ENDED))
    (asserts! (> stake-amount u0) (err ERR-INVALID-STAKE))
    (asserts! (is-none (get-vote proposal-id tx-sender)) (err ERR-ALREADY-VOTED))
    (let ((balance (contract-call? .refurb-token get-balance tx-sender)))
      (asserts! (>= balance stake-amount) (err ERR-INSUFFICIENT-BALANCE))
      (try! (contract-call? .refurb-token transfer stake-amount tx-sender (as-contract tx-sender)))
      (map-insert votes
        { proposal-id: proposal-id, voter: tx-sender }
        { stake: stake-amount, support: support }
      )
      (add-staked tx-sender stake-amount)
      (let ((quadratic-weight (sqrt-uint stake-amount)))
        (map-set proposals proposal-id
          (merge proposal
            {
              yes-votes: (if support (+ (get yes-votes proposal) quadratic-weight) (get yes-votes proposal)),
              no-votes: (if support (get no-votes proposal) (+ (get no-votes proposal) quadratic-weight)),
              total-staked: (+ (get total-staked proposal) stake-amount)
            }
          )
        )
        (ok true)
      )
    )
  )
)

(define-public (end-proposal (proposal-id uint))
  (let ((proposal (unwrap! (map-get? proposals proposal-id) (err ERR-PROPOSAL-NOT-FOUND))))
    (asserts! (>= block-height (get end-block proposal)) (err ERR-VOTING-ENDED))
    (asserts! (not (get executed proposal)) (err ERR-PROPOSAL-EXECUTED))
    (let ((yes (get yes-votes proposal))
          (no (get no-votes proposal))
          (total (+ yes no)))
      (if (is-eq total u0)
        (begin
          (map-set proposals proposal-id (merge proposal { executed: true }))
          (ok false)
        )
        (let ((yes-percentage (/ (* yes u10000) total)))
          (map-set proposals proposal-id (merge proposal { executed: true }))
          (ok (>= yes-percentage (* (get threshold proposal) u100)))
        )
      )
    )
  )
)

(define-public (withdraw-stake (proposal-id uint))
  (let ((vote-entry (unwrap! (get-vote proposal-id tx-sender) (err ERR-ALREADY-VOTED)))
       (proposal (unwrap! (map-get? proposals proposal-id) (err ERR-PROPOSAL-NOT-FOUND))))
    (asserts! (or (get executed proposal) (>= block-height (get end-block proposal))) (err ERR-VOTING-ENDED))
    (map-delete votes { proposal-id: proposal-id, voter: tx-sender })
    (subtract-staked tx-sender (get stake vote-entry))
    (as-contract (try! (contract-call? .refurb-token transfer (get stake vote-entry) tx-sender tx-sender)))
    (ok true)
  )
)